import { BrowserWindow } from 'electron'
import {
  BOARD_DISPATCH_BLOCKED_CHANNEL,
  type BoardDispatchBlockedEvent
} from '../../shared/session-relations/board-dispatch'
import type { SessionHookBlockEntry } from '../../shared/session-relations/session-hook-block'
import { SESSION_HOOK_BLOCKS_CHANGED_CHANNEL } from '../../shared/session-relations/session-hook-block'
import type { SessionRelationsResult } from '../../shared/session-relations/session-relation-types'
import type { BoardHookBlockStore } from './board-hook-block-store'
import { liveHookBlockProviderIds } from './session-hook-block-provider-ids'

/** Attaches each undismissed hook block to its worker's dispatch, and lists them all by session. */
export async function attachSessionHookBlocks(
  result: SessionRelationsResult,
  store: BoardHookBlockStore,
  workspaceOf: (sessionId: string) => string | null,
  providerIdsOf: (orcaSessionId: string) => string[] = liveHookBlockProviderIds.providerIdsOf
): Promise<SessionRelationsResult> {
  await store.ready
  const active = store.active()
  if (active.length === 0) {
    return result
  }
  const byDispatch = new Map(
    active.flatMap((entry) => (entry.dispatchId ? [[entry.dispatchId, entry] as const] : []))
  )
  // Board nodes are keyed by provider session id, so each provider session the chat owns gets its own entry;
  // a chat with no known provider session keeps its Orca id.
  const entries = active.flatMap(
    ({ dispatchId: _dispatchId, ...entry }): SessionHookBlockEntry[] => {
      const workspaceId = workspaceOf(entry.sessionId)
      const base = {
        ...entry,
        orcaSessionId: entry.sessionId,
        ...(workspaceId ? { workspaceId } : {})
      }
      const providerIds = providerIdsOf(entry.sessionId)
      return providerIds.length > 0
        ? providerIds.map((sessionId) => ({ ...base, sessionId }))
        : [base]
    }
  )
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

/** Tells every window a dispatch it sent was blocked, so the owner sees a banner. */
export function broadcastBoardDispatchBlocked(event: BoardDispatchBlockedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(BOARD_DISPATCH_BLOCKED_CHANNEL, event)
    }
  }
}
