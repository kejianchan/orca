// One read and one change subscription per window for every chat's delivery rows and waiting list: rows that
// mount together ask in one request.
import type { ChatReviews } from '../../../../../shared/session-relations/dispatch-review-types'

type ChatEntry = {
  ids: Set<string>
  data: ChatReviews | null
  listeners: Set<() => void>
  queued: boolean
  generation: number
}

const chats = new Map<string, ChatEntry>()
let unsubscribeChanges: (() => void) | null = null

/** Absent on a preload that predates these calls. */
function reviewApi(): Window['api']['aiVault'] | null {
  const api = window.api?.aiVault
  return typeof api?.readChatReviews === 'function' ? api : null
}

function entryOf(chatSessionId: string): ChatEntry {
  let entry = chats.get(chatSessionId)
  if (!entry) {
    entry = { ids: new Set(), data: null, listeners: new Set(), queued: false, generation: 0 }
    chats.set(chatSessionId, entry)
  }
  return entry
}

export function refreshChatReviews(chatSessionId: string): void {
  const entry = chats.get(chatSessionId)
  if (!entry || entry.queued || !reviewApi()) {
    return
  }
  entry.queued = true
  queueMicrotask(() => void read(chatSessionId, entry))
}

async function read(chatSessionId: string, entry: ChatEntry): Promise<void> {
  entry.queued = false
  const generation = ++entry.generation
  try {
    const next = await reviewApi()?.readChatReviews({ chatSessionId, dispatchIds: [...entry.ids] })
    // A later read may have answered first.
    if (!next || generation !== entry.generation) {
      return
    }
    entry.data = { ...next, recorded: { ...entry.data?.recorded, ...next.recorded } }
    for (const listener of entry.listeners) {
      listener()
    }
  } catch (error) {
    // An older host has no handler: the chat shows nothing.
    console.warn('[chat-reviews] could not read:', error)
  }
}

export function subscribeChatReviews(
  chatSessionId: string,
  dispatchId: string | null,
  listener: () => void
): () => void {
  const entry = entryOf(chatSessionId)
  const stale = entry.listeners.size === 0 || (dispatchId !== null && !entry.ids.has(dispatchId))
  entry.listeners.add(listener)
  if (dispatchId !== null) {
    entry.ids.add(dispatchId)
  }
  // Subscribed before the first read, so a change between the two is not lost.
  unsubscribeChanges ??=
    reviewApi()?.onChatReviewsChanged?.(() => {
      for (const id of chats.keys()) {
        if (chats.get(id)!.listeners.size > 0) {
          refreshChatReviews(id)
        }
      }
    }) ?? null
  if (stale) {
    refreshChatReviews(chatSessionId)
  }
  return () => {
    entry.listeners.delete(listener)
    if ([...chats.values()].every((chat) => chat.listeners.size === 0)) {
      unsubscribeChanges?.()
      unsubscribeChanges = null
    }
  }
}

export function chatReviewsSnapshot(chatSessionId: string): ChatReviews | null {
  return chats.get(chatSessionId)?.data ?? null
}
