import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { SessionRelationStore } from './session-relation-store'
import type { SessionRelationChatWorkspace } from './session-relation-parent-chat-backfill'

type DbHandle = Pick<OrchestrationDb, 'db'>

// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

type WorkerPlace = { worktreeId: string | null; assigneeChat: string | null }

/**
 * Per dispatch still in the database: the workspace `worker-start` placed its worker in, and the Orca chat the
 * worker is when it is one. Dispatches whose rows are gone are absent.
 */
export function readWorkerPlaces(db: DbHandle, ids: readonly string[]): Map<string, WorkerPlace> {
  const places = new Map<string, WorkerPlace>()
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const chunk = ids.slice(i, i + IDS_PER_QUERY)
    const marks = chunk.map(() => '?').join(',')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly these columns.
    const rows = db.db
      .prepare(
        `SELECT d.id AS id, w.worktree_id AS worktree_id, d.assignee_orca_session_id AS assignee_chat
         FROM dispatch_contexts d LEFT JOIN worker_dispatches w ON w.dispatch_id = d.id
         WHERE d.id IN (${marks})
         UNION ALL
         SELECT w.dispatch_id AS id, w.worktree_id AS worktree_id, NULL AS assignee_chat
         FROM worker_dispatches w
         WHERE w.dispatch_id IN (${marks})
           AND NOT EXISTS (SELECT 1 FROM dispatch_contexts d WHERE d.id = w.dispatch_id)`
      )
      .all(...chunk, ...chunk) as {
      id: string
      worktree_id: string | null
      assignee_chat: string | null
    }[]
    for (const row of rows) {
      places.set(row.id, { worktreeId: row.worktree_id, assigneeChat: row.assignee_chat })
    }
  }
  return places
}

/** A chat worker's own chat workspace first, else the workspace its worker-start placed it in. */
export function workerPlaceWorkspace(
  place: WorkerPlace | undefined,
  chatWorkspace: SessionRelationChatWorkspace | undefined
): string | null {
  const chat = place?.assigneeChat ? (chatWorkspace?.(place.assigneeChat) ?? null) : null
  return chat ?? place?.worktreeId ?? null
}

/**
 * Fills the workspace each recorded worker ran in, for records written before it was kept, from dispatch rows that
 * still exist. A record whose row is retired, or whose row places it nowhere, stays as it is.
 */
export async function backfillChildWorkspaces(
  db: DbHandle | null,
  store: SessionRelationStore,
  chatWorkspace?: SessionRelationChatWorkspace
): Promise<number> {
  if (!db) {
    return 0
  }
  const missing = (await store.list())
    .filter((relation) => !relation.childWorkspaceId)
    .map((relation) => relation.dispatchId)
  if (missing.length === 0) {
    return 0
  }
  const places = readWorkerPlaces(db, missing)
  const entries: { dispatchId: string; childWorkspaceId: string }[] = []
  for (const dispatchId of missing) {
    const workspace = workerPlaceWorkspace(places.get(dispatchId), chatWorkspace)
    if (workspace) {
      entries.push({ dispatchId, childWorkspaceId: workspace })
    }
  }
  return entries.length > 0 ? store.setChildWorkspaces(entries) : 0
}
