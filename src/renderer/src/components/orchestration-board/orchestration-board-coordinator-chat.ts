import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelation } from '../../../../shared/session-relations/session-relation-types'

/** The Orca chat a coordinator conversation belonged to when it dispatched; a chat keeps its id across /clear. */
export type BoardCoordinatorChat = {
  orcaSessionId: string
  /** The chat's workspace as recorded; tells whose bot the chat is once Session History no longer links them. */
  workspaceId: string | null
  /** The chat has moved on to another conversation since (a /clear): Session History lists the chat, but not on this one. */
  cleared: boolean
}

/** Per coordinator conversation (provider session id): the chat its earliest chat-sent record names. */
export function boardCoordinatorChats(
  ordered: readonly Pick<SessionRelation, 'parent' | 'parentOrcaSessionId' | 'parentWorkspaceId'>[],
  vaultBySessionId: ReadonlyMap<string, AiVaultSession>,
  sessions: readonly AiVaultSession[]
): Map<string, BoardCoordinatorChat> {
  const chats = new Map<string, { orcaSessionId: string; workspaceId: string | null }>()
  for (const relation of ordered) {
    const chatId = relation.parentOrcaSessionId
    if (!chatId) {
      continue
    }
    const existing = chats.get(relation.parent.sessionId)
    if (!existing) {
      chats.set(relation.parent.sessionId, {
        orcaSessionId: chatId,
        workspaceId: relation.parentWorkspaceId ?? null
      })
    } else if (!existing.workspaceId && existing.orcaSessionId === chatId) {
      existing.workspaceId = relation.parentWorkspaceId ?? null
    }
  }
  if (chats.size === 0) {
    return new Map()
  }
  // A chat Session History still lists: the conversation it continues now carries its id.
  const listedChats = new Set<string>()
  for (const session of sessions) {
    const chatId = session.structuredSession?.sessionId
    if (chatId) {
      listedChats.add(chatId)
    }
  }
  const out = new Map<string, BoardCoordinatorChat>()
  for (const [sessionId, chat] of chats) {
    const own = vaultBySessionId.get(sessionId)?.structuredSession?.sessionId ?? null
    out.set(sessionId, {
      ...chat,
      cleared: own !== chat.orcaSessionId && listedChats.has(chat.orcaSessionId)
    })
  }
  return out
}
