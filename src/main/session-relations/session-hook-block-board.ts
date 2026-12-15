import { BrowserWindow } from 'electron'
import type { SessionHookBlockEntry } from '../../shared/session-relations/session-hook-block'
import { SESSION_HOOK_BLOCKS_CHANGED_CHANNEL } from '../../shared/session-relations/session-hook-block'
import type { SessionRelationsResult } from '../../shared/session-relations/session-relation-types'
import type { BoardHookBlockStore } from './board-hook-block-store'

/** Attaches each undismissed hook block to its worker's dispatch, and lists them all by session. */
export async function attachSessionHookBlocks(
  result: SessionRelationsResult,
  store: BoardHookBlockStore,
  workspaceOf: (sessionId: string) => string | null
): Promise<SessionRelationsResult> {
  await store.ready
  const active = store.active()
  if (active.length === 0) {
    return result
  }
  const byDispatch = new Map(
    active.flatMap((entry) => (entry.dispatchId ? [[entry.dispatchId, entry] as const] : []))
  )
  const entries = active.map(({ dispatchId: _dispatchId, ...entry }): SessionHookBlockEntry => {
    const workspaceId = workspaceOf(entry.sessionId)
    return workspaceId ? { ...entry, workspaceId } : entry
  })
  return {
    ...result,
    relations: result.relations.map((relation) => {
      const found = byDispatch.get(relation.dispatchId)
      if (!found) {
        return relation
      }
      const { dispatchId: _dispatchId, sessionId: _sessionId, ...hookBlock } = found
      return { ...relation, hookBlock }
    }),
    sessionHookBlocks: entries
  }
}

/** Pushes a refresh to every window whenever a hook block appears, merges or is dismissed. */
export function installSessionHookBlockBroadcast(store: BoardHookBlockStore): () => void {
  return store.onChange(() => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(SESSION_HOOK_BLOCKS_CHANGED_CHANNEL)
      }
    }
  })
}
