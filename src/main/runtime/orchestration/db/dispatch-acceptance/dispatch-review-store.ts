import type { OrchestrationDb } from '../orchestration-db'
import {
  isDispatchOpenReviewDecision,
  type DispatchOpenReviewDecision
} from '../../../../../shared/session-relations/dispatch-review-types'

type DbHandle = Pick<OrchestrationDb, 'db'>

/**
 * Created when the database opens, beside `dispatch_acceptances`, so an older Orca opening the same file ignores
 * them. `dispatch_review_meta.enabled_at` is when this Orca first opened the database.
 */
export const DISPATCH_REVIEW_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS dispatch_review_decisions (
    dispatch_id  TEXT PRIMARY KEY,
    run_id       TEXT,
    decision     TEXT NOT NULL CHECK(decision IN ('changes', 'undecided')),
    decided_at   INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dispatch_review_decisions_run ON dispatch_review_decisions(run_id);
  CREATE TABLE IF NOT EXISTS dispatch_review_chats (
    dispatch_id      TEXT NOT NULL,
    chat_session_id  TEXT NOT NULL,
    run_id           TEXT,
    PRIMARY KEY (dispatch_id, chat_session_id)
  );
  CREATE INDEX IF NOT EXISTS idx_dispatch_review_chats_run ON dispatch_review_chats(run_id);
  CREATE TABLE IF NOT EXISTS dispatch_review_undo_notices (
    chat_session_id  TEXT NOT NULL,
    dispatch_id      TEXT NOT NULL,
    title            TEXT NOT NULL,
    PRIMARY KEY (chat_session_id, dispatch_id)
  );
  CREATE TABLE IF NOT EXISTS dispatch_review_asks (
    message_key  TEXT PRIMARY KEY,
    asked_at     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS dispatch_review_deferred (
    follow_up_dispatch_id  TEXT PRIMARY KEY,
    dispatch_id            TEXT NOT NULL,
    run_id                 TEXT,
    choice                 TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dispatch_review_deferred_run ON dispatch_review_deferred(run_id);
  CREATE TABLE IF NOT EXISTS dispatch_review_owner_marks (
    dispatch_id  TEXT PRIMARY KEY,
    mark         INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS dispatch_review_meta (
    key    TEXT PRIMARY KEY,
    value  INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO dispatch_review_meta (key, value)
    VALUES ('enabled_at', CAST(strftime('%s', 'now') AS INTEGER) * 1000);
`

const ASKS_KEPT_MS = 30 * 24 * 60 * 60 * 1000
// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

function ensureTables(db: DbHandle): void {
  db.db.exec(DISPATCH_REVIEW_SCHEMA_SQL)
}

// Reads never create: an older file, or a test double, may not have the table.
function hasTable(db: DbHandle, name: string): boolean {
  return (
    db.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
    undefined
  )
}

export function readReviewDecisions(
  db: DbHandle,
  dispatchIds: readonly string[]
): Map<string, DispatchOpenReviewDecision> {
  const found = new Map<string, DispatchOpenReviewDecision>()
  if (dispatchIds.length === 0 || !hasTable(db, 'dispatch_review_decisions')) {
    return found
  }
  for (let i = 0; i < dispatchIds.length; i += IDS_PER_QUERY) {
    const chunk = dispatchIds.slice(i, i + IDS_PER_QUERY)
    const rows = db.db
      .prepare(
        `SELECT dispatch_id, decision FROM dispatch_review_decisions WHERE dispatch_id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk)
    for (const row of rows) {
      if (isDispatchOpenReviewDecision(row.decision)) {
        found.set(String(row.dispatch_id), row.decision)
      }
    }
  }
  return found
}

export function recordReviewDecision(
  db: DbHandle,
  dispatchId: string,
  runId: string | null,
  decision: DispatchOpenReviewDecision,
  now: number
): void {
  ensureTables(db)
  db.db
    .prepare(
      `INSERT OR REPLACE INTO dispatch_review_decisions (dispatch_id, run_id, decision, decided_at)
       VALUES (?, ?, ?, ?)`
    )
    .run(dispatchId, runId, decision, now)
}

/** Null when this database has not recorded it. */
export function readReviewEnabledAt(db: DbHandle): number | null {
  if (!hasTable(db, 'dispatch_review_meta')) {
    return null
  }
  const row = db.db.prepare("SELECT value FROM dispatch_review_meta WHERE key = 'enabled_at'").get()
  return typeof row?.value === 'number' ? row.value : null
}

export function recordReviewChat(
  db: DbHandle,
  dispatchId: string,
  chatSessionId: string,
  runId: string | null
): void {
  ensureTables(db)
  db.db
    .prepare(
      `INSERT OR IGNORE INTO dispatch_review_chats (dispatch_id, chat_session_id, run_id)
       VALUES (?, ?, ?)`
    )
    .run(dispatchId, chatSessionId, runId)
}

export function readReviewChats(db: DbHandle, dispatchId: string): string[] {
  if (!hasTable(db, 'dispatch_review_chats')) {
    return []
  }
  return db.db
    .prepare('SELECT chat_session_id FROM dispatch_review_chats WHERE dispatch_id = ?')
    .all(dispatchId)
    .map((row) => String(row.chat_session_id))
}

export type ReviewUndoNotice = { dispatchId: string; title: string }

export function addReviewUndoNotice(
  db: DbHandle,
  chatSessionId: string,
  notice: ReviewUndoNotice
): void {
  ensureTables(db)
  db.db
    .prepare(
      `INSERT OR REPLACE INTO dispatch_review_undo_notices (chat_session_id, dispatch_id, title)
       VALUES (?, ?, ?)`
    )
    .run(chatSessionId, notice.dispatchId, notice.title)
}

export function readReviewUndoNotices(db: DbHandle, chatSessionId: string): ReviewUndoNotice[] {
  if (!hasTable(db, 'dispatch_review_undo_notices')) {
    return []
  }
  return db.db
    .prepare(
      'SELECT dispatch_id, title FROM dispatch_review_undo_notices WHERE chat_session_id = ? ORDER BY rowid'
    )
    .all(chatSessionId)
    .map((row) => ({ dispatchId: String(row.dispatch_id), title: String(row.title) }))
}

/** Without a chat, drops the dispatch's notice in every chat (it was recorded again). */
export function removeReviewUndoNotice(
  db: DbHandle,
  dispatchId: string,
  chatSessionId?: string
): void {
  if (!hasTable(db, 'dispatch_review_undo_notices')) {
    return
  }
  db.db
    .prepare(
      'DELETE FROM dispatch_review_undo_notices WHERE dispatch_id = ?1 AND (?2 IS NULL OR chat_session_id = ?2)'
    )
    .run(dispatchId, chatSessionId ?? null)
}

/** True when this message was not asked about before; the claim survives a restart. */
export function claimReviewAsk(db: DbHandle, messageKey: string, now: number): boolean {
  ensureTables(db)
  db.db.prepare('DELETE FROM dispatch_review_asks WHERE asked_at < ?').run(now - ASKS_KEPT_MS)
  return (
    db.db
      .prepare('INSERT OR IGNORE INTO dispatch_review_asks (message_key, asked_at) VALUES (?, ?)')
      .run(messageKey, now).changes === 1
  )
}

/** What a follow-up chose, kept while its start is unconfirmed; `choice` is the caller's JSON. */
export function keepDeferredReview(
  db: DbHandle,
  entry: { followUpDispatchId: string; dispatchId: string; runId: string | null; choice: string }
): void {
  ensureTables(db)
  db.db
    .prepare(
      `INSERT OR REPLACE INTO dispatch_review_deferred
         (follow_up_dispatch_id, dispatch_id, run_id, choice) VALUES (?, ?, ?, ?)`
    )
    .run(entry.followUpDispatchId, entry.dispatchId, entry.runId, entry.choice)
}

/** Removes and returns the follow-up's kept choice, so only one confirmation records it. */
export function takeDeferredReview(db: DbHandle, followUpDispatchId: string): string | null {
  if (!hasTable(db, 'dispatch_review_deferred')) {
    return null
  }
  const row = db.db
    .prepare(
      'DELETE FROM dispatch_review_deferred WHERE follow_up_dispatch_id = ? RETURNING choice'
    )
    .get(followUpDispatchId)
  return typeof row?.choice === 'string' ? row.choice : null
}

/** The follow-ups whose start nobody has confirmed yet. */
export function readDeferredFollowUps(db: DbHandle): Set<string> {
  if (!hasTable(db, 'dispatch_review_deferred')) {
    return new Set()
  }
  return new Set(
    db.db
      .prepare('SELECT follow_up_dispatch_id AS id FROM dispatch_review_deferred')
      .all()
      .map((row) => String(row.id))
  )
}

/** Voids every choice still waiting to be recorded on this delivery. */
export function dropDeferredReviews(db: DbHandle, dispatchId: string): void {
  if (hasTable(db, 'dispatch_review_deferred')) {
    db.db.prepare('DELETE FROM dispatch_review_deferred WHERE dispatch_id = ?').run(dispatchId)
  }
}

/** How often this delivery was recorded or undone; a follow-up compares it with what it saw when sent. */
export function readOwnerMark(db: DbHandle, dispatchId: string): number {
  if (!hasTable(db, 'dispatch_review_owner_marks')) {
    return 0
  }
  const row = db.db
    .prepare('SELECT mark FROM dispatch_review_owner_marks WHERE dispatch_id = ?')
    .get(dispatchId)
  return typeof row?.mark === 'number' ? row.mark : 0
}

export function bumpOwnerMark(db: DbHandle, dispatchId: string): void {
  ensureTables(db)
  db.db
    .prepare(
      `INSERT INTO dispatch_review_owner_marks (dispatch_id, mark) VALUES (?, 1)
       ON CONFLICT(dispatch_id) DO UPDATE SET mark = mark + 1`
    )
    .run(dispatchId)
}
