import type { OrchestrationDb } from '../orchestration-db'
import {
  isSessionRelationAwaiting,
  type SessionRelationAcceptance
} from '../../../../../shared/session-relations/session-relation-types'

type DbHandle = Pick<OrchestrationDb, 'db'>

/**
 * The user's formal acceptance of a finished dispatch that waited on review or a reply. Created when the database
 * opens rather than by a numbered migration, so an older Orca opening the same file just ignores it. Retired with its
 * Run; the session relation record keeps a copy after that.
 */
export const DISPATCH_ACCEPTANCES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS dispatch_acceptances (
    dispatch_id  TEXT PRIMARY KEY,
    run_id       TEXT,
    kind         TEXT NOT NULL CHECK(kind IN ('accepted', 'answered')),
    awaiting     TEXT NOT NULL CHECK(awaiting IN ('review', 'reply')),
    accepted_by  TEXT NOT NULL,
    note         TEXT,
    source       TEXT NOT NULL CHECK(source IN ('cli', 'board')),
    accepted_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dispatch_acceptances_run ON dispatch_acceptances(run_id);
`

type AcceptanceRow = {
  dispatch_id: string
  kind: string
  awaiting: string
  accepted_by: string
  note: string | null
  source: string
  accepted_at: number
}

function fromRow(row: AcceptanceRow): SessionRelationAcceptance | undefined {
  if (
    (row.kind !== 'accepted' && row.kind !== 'answered') ||
    !isSessionRelationAwaiting(row.awaiting) ||
    (row.source !== 'cli' && row.source !== 'board')
  ) {
    return undefined
  }
  return {
    kind: row.kind,
    awaiting: row.awaiting,
    at: row.accepted_at,
    by: row.accepted_by,
    ...(row.note ? { note: row.note } : {}),
    source: row.source
  }
}

// An older database file opened by this build already has the table; a test double may not.
function hasTable(db: DbHandle): boolean {
  return (
    db.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dispatch_acceptances'")
      .get() !== undefined
  )
}

export function getDispatchAcceptance(
  db: DbHandle,
  dispatchId: string
): SessionRelationAcceptance | undefined {
  if (!hasTable(db)) {
    return undefined
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns AcceptanceRow names.
  const row = db.db
    .prepare('SELECT * FROM dispatch_acceptances WHERE dispatch_id = ?')
    .get(dispatchId) as AcceptanceRow | undefined
  return row ? fromRow(row) : undefined
}

// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

export function readDispatchAcceptances(
  db: DbHandle,
  ids: readonly string[]
): Map<string, SessionRelationAcceptance> {
  const found = new Map<string, SessionRelationAcceptance>()
  if (ids.length === 0 || !hasTable(db)) {
    return found
  }
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const chunk = ids.slice(i, i + IDS_PER_QUERY)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns AcceptanceRow names.
    const rows = db.db
      .prepare(
        `SELECT * FROM dispatch_acceptances WHERE dispatch_id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as AcceptanceRow[]
    for (const row of rows) {
      const acceptance = fromRow(row)
      if (acceptance) {
        found.set(row.dispatch_id, acceptance)
      }
    }
  }
  return found
}

/** Records the acceptance unless one exists; returns the one that is stored either way. */
export function recordDispatchAcceptance(
  db: DbHandle,
  dispatchId: string,
  runId: string | null,
  acceptance: SessionRelationAcceptance
): { acceptance: SessionRelationAcceptance; duplicate: boolean } {
  db.db.exec(DISPATCH_ACCEPTANCES_SCHEMA_SQL)
  const inserted = db.db
    .prepare(
      `INSERT OR IGNORE INTO dispatch_acceptances
         (dispatch_id, run_id, kind, awaiting, accepted_by, note, source, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      dispatchId,
      runId,
      acceptance.kind,
      acceptance.awaiting,
      acceptance.by,
      acceptance.note ?? null,
      acceptance.source,
      acceptance.at
    )
  if (inserted.changes === 1) {
    return { acceptance, duplicate: false }
  }
  return { acceptance: getDispatchAcceptance(db, dispatchId) ?? acceptance, duplicate: true }
}

/** Removes the acceptance; false when there was none. */
export function deleteDispatchAcceptance(db: DbHandle, dispatchId: string): boolean {
  if (!hasTable(db)) {
    return false
  }
  return (
    db.db.prepare('DELETE FROM dispatch_acceptances WHERE dispatch_id = ?').run(dispatchId)
      .changes === 1
  )
}
