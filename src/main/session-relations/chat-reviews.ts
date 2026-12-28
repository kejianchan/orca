// What one chat's review UI reads, and the notice that it may have changed. The runtime sources are set once at
// startup so the IPC and the accept rule need not import the runtime.
import type { ChatReviews } from '../../shared/session-relations/dispatch-review-types'
import type { SessionRelationAcceptance } from '../../shared/session-relations/session-relation-types'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import { readReviewEnabledAt } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { listPendingReviews } from './pending-reviews'
import type { SessionRelationStore } from './session-relation-store'

type DbHandle = Pick<OrchestrationDb, 'db'>

/** Deliveries that ended longer than this before this Orca first opened the database stay on the board only. */
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000

export type ChatReviewSource = {
  db: () => DbHandle | null
  /** Whether the chat (by /clear root) is a bot's Home Chat, which also lists other chats' items. */
  isHomeChat: (chatSessionId: string) => boolean
}

let source: ChatReviewSource | null = null
const listeners = new Set<() => void>()

export function setChatReviewSource(next: ChatReviewSource | null): void {
  source = next
}

export function chatReviewSource(): ChatReviewSource | null {
  return source
}

export function onChatReviewsChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A delivery ended, was followed up, recorded or undone: readers read again. */
export function notifyChatReviewsChanged(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error) {
      console.warn('[chat-reviews] a change listener failed', error)
    }
  }
}

export async function listChatPendingReviews(
  db: DbHandle,
  store: SessionRelationStore,
  chatSessionId: string,
  home: boolean
): ReturnType<typeof listPendingReviews> {
  const enabledAt = readReviewEnabledAt(db)
  return enabledAt === null
    ? { own: [], others: [], moreOthers: 0 }
    : listPendingReviews(db, store, { chatSessionId, home, since: enabledAt - LOOKBACK_MS })
}

export async function readChatReviews(
  store: SessionRelationStore,
  args: { chatSessionId: string; dispatchIds?: readonly string[] }
): Promise<ChatReviews> {
  const db = source?.db()
  if (!source || !db) {
    return { own: [], others: [], moreOthers: 0, recorded: {} }
  }
  const chat = createChatOrcaSessionIdResolver()(args.chatSessionId)
  const list = await listChatPendingReviews(db, store, chat, source.isHomeChat(chat))
  const ids = args.dispatchIds ?? []
  const accepted = readDispatchAcceptances(db, ids)
  const relations = new Map((await store.list()).map((entry) => [entry.dispatchId, entry]))
  const recorded: Record<string, SessionRelationAcceptance | null> = {}
  for (const id of ids) {
    recorded[id] = accepted.get(id) ?? relations.get(id)?.acceptance ?? null
  }
  return { ...list, recorded }
}
