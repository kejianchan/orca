import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { SessionRelationStore } from './session-relation-store'

type DbHandle = Pick<OrchestrationDb, 'db'>

/** Resolves an Orca chat's workspace; absent where only the chat id can be backfilled. */
export type SessionRelationChatWorkspace = (orcaSessionId: string) => string | null

// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

function readCreatorChats(db: DbHandle, ids: readonly string[]): Map<string, string> {
  const chats = new Map<string, string>()
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    const chunk = ids.slice(i, i + IDS_PER_QUERY)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly these columns.
    const rows = db.db
      .prepare(
        `SELECT id, creator_orca_session_id FROM dispatch_contexts
         WHERE creator_orca_session_id IS NOT NULL AND id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as { id: string; creator_orca_session_id: string }[]
    for (const row of rows) {
      chats.set(row.id, row.creator_orca_session_id)
    }
  }
  return chats
}

/**
 * Fills which Orca chat sent each recorded dispatch, from its dispatch row, and that chat's workspace, for records
 * written before they were kept. A terminal coordinator's dispatch names no chat and stays as it is.
 */
export async function backfillParentChats(
  db: DbHandle | null,
  store: SessionRelationStore,
  chatWorkspace?: SessionRelationChatWorkspace
): Promise<number> {
  const missing = (await store.list()).filter(
    (relation) => !relation.parentOrcaSessionId || !relation.parentWorkspaceId
  )
  if (missing.length === 0) {
    return 0
  }
  const needsRow = missing
    .filter((relation) => !relation.parentOrcaSessionId)
    .map((relation) => relation.dispatchId)
  const creators = db && needsRow.length > 0 ? readCreatorChats(db, needsRow) : new Map()
  const workspaces = new Map<string, string | null>()
  const workspaceOf = (chatId: string): string | null => {
    if (!chatWorkspace) {
      return null
    }
    if (!workspaces.has(chatId)) {
      workspaces.set(chatId, chatWorkspace(chatId))
    }
    return workspaces.get(chatId) ?? null
  }
  const entries: Parameters<SessionRelationStore['setParentChats']>[0][number][] = []
  for (const relation of missing) {
    const chatId = relation.parentOrcaSessionId ?? creators.get(relation.dispatchId)
    if (!chatId) {
      continue
    }
    const workspace = relation.parentWorkspaceId ?? workspaceOf(chatId)
    if (relation.parentOrcaSessionId && !workspace) {
      continue
    }
    entries.push({
      dispatchId: relation.dispatchId,
      parentOrcaSessionId: chatId,
      parentWorkspaceId: workspace
    })
  }
  return entries.length > 0 ? store.setParentChats(entries) : 0
}
