// The board's records beside the revisions, per entry id: dispatches, the owner's "won't fix" and what developers
// reported. Plain functions over the database so `ReviewChecklistDb` stays the one place that opens it.
import type SyncDatabase from '../sqlite/sync-database'
import type {
  ReviewBoardState,
  ReviewChecklistReviewer,
  ReviewDispatchRecord,
  ReviewEntryBoardRecord,
  ReviewEntryRef,
  ReviewItemProgress,
  ReviewProgressState
} from '../../shared/session-relations/review-checklist-board'
import { parseJson, progressOf, text, textOrNull } from './review-checklist-db-rows'
import { parseTarget } from './review-checklist-store'

export function insertDispatch(
  db: SyncDatabase,
  workspaceKey: string,
  ref: ReviewEntryRef,
  dispatch: ReviewDispatchRecord
): void {
  db.prepare(
    `INSERT INTO review_dispatches (workspace_key, entry_key, fingerprint, at, target_json, session_id, checklist, delivery_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    workspaceKey,
    ref.key,
    ref.fingerprint,
    dispatch.at,
    JSON.stringify(dispatch.target),
    dispatch.sessionId,
    dispatch.checklist,
    dispatch.deliveryId ?? null
  )
}

export function insertWontfix(
  db: SyncDatabase,
  workspaceKey: string,
  ref: ReviewEntryRef,
  at: number
): void {
  db.prepare(
    'INSERT OR REPLACE INTO review_marks (workspace_key, entry_key, fingerprint, at) VALUES (?, ?, ?, ?)'
  ).run(workspaceKey, ref.key, ref.fingerprint, at)
}

export function deleteWontfix(db: SyncDatabase, workspaceKey: string, ref: ReviewEntryRef): void {
  db.prepare(
    'DELETE FROM review_marks WHERE workspace_key = ? AND (entry_key = ? OR fingerprint = ?)'
  ).run(workspaceKey, ref.key, ref.fingerprint)
}

/** Records kept under `fp:<fingerprint>` before the entry had an id move to its id. */
export function adoptFingerprintKeys(
  db: SyncDatabase,
  workspaceKey: string,
  ref: ReviewEntryRef
): void {
  if (ref.key.startsWith('fp:')) {
    return
  }
  for (const table of ['review_dispatches', 'review_marks']) {
    db.prepare(
      `UPDATE OR REPLACE ${table} SET entry_key = ? WHERE workspace_key = ? AND fingerprint = ? AND entry_key LIKE 'fp:%'`
    ).run(ref.key, workspaceKey, ref.fingerprint)
  }
}

/** Dispatches and "won't fix" marks in the board's shape, by workspace then entry key. */
export function readBoardState(db: SyncDatabase): ReviewBoardState {
  const state: ReviewBoardState = {}
  const recordOf = (
    workspaceKey: string,
    key: string,
    fingerprint: string
  ): ReviewEntryBoardRecord => {
    const entries = (state[workspaceKey] ??= {})
    return (entries[key] ??= { fingerprint, dispatches: [], wontfix: null })
  }
  for (const row of db.prepare('SELECT * FROM review_dispatches ORDER BY at, id').all()) {
    const target = parseTarget(parseJson(row.target_json))
    if (!target) {
      continue
    }
    const record = recordOf(
      text(row, 'workspace_key'),
      text(row, 'entry_key'),
      text(row, 'fingerprint')
    )
    record.fingerprint = text(row, 'fingerprint')
    record.dispatches.push({
      at: Number(row.at),
      target,
      sessionId: textOrNull(row, 'session_id'),
      checklist: text(row, 'checklist'),
      ...(row.delivery_id ? { deliveryId: text(row, 'delivery_id') } : {})
    })
  }
  for (const row of db.prepare('SELECT * FROM review_marks').all()) {
    recordOf(text(row, 'workspace_key'), text(row, 'entry_key'), text(row, 'fingerprint')).wontfix =
      {
        at: Number(row.at)
      }
  }
  return state
}

export function insertProgress(
  db: SyncDatabase,
  workspaceKey: string,
  ids: readonly string[],
  report: {
    at: number
    state: ReviewProgressState
    by: ReviewChecklistReviewer
    itemNumber: number | null
    note: string | null
  }
): void {
  const insert = db.prepare(
    `INSERT INTO review_progress (workspace_key, entry_id, at, state, by_bot_id, by_bot_name, by_session_id,
      item_number, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const id of ids) {
    insert.run(
      workspaceKey,
      id,
      report.at,
      report.state,
      report.by.botId,
      report.by.botName,
      report.by.sessionId,
      report.itemNumber,
      report.note
    )
  }
}

/** The newest report per entry id of a workspace. */
export function readProgress(db: SyncDatabase, workspaceKey: string): ReviewItemProgress[] {
  return db
    .prepare(
      `SELECT * FROM review_progress p WHERE workspace_key = ? AND id = (
        SELECT id FROM review_progress q WHERE q.workspace_key = p.workspace_key AND q.entry_id = p.entry_id
        ORDER BY at DESC, id DESC LIMIT 1)`
    )
    .all(workspaceKey)
    .map(progressOf)
}
