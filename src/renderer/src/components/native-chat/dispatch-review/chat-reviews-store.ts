// One read and one change subscription per window for every chat's delivery rows and waiting list: rows that
// mount together ask in one request.
import type { ChatReviews } from '../../../../../shared/session-relations/dispatch-review-types'

/** The most ids the host answers in one read (`parseChatReviewsArgs`); more are asked in batches. */
const IDS_PER_READ = 500

type ChatEntry = {
  /** How many mounted rows ask about each dispatch. */
  ids: Map<string, number>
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
    entry = { ids: new Map(), data: null, listeners: new Set(), queued: false, generation: 0 }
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
    const next = await readInBatches(chatSessionId, [...entry.ids.keys()])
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

async function readInBatches(
  chatSessionId: string,
  ids: readonly string[]
): Promise<ChatReviews | null> {
  const api = reviewApi()
  if (!api) {
    return null
  }
  const batches = [ids.slice(0, IDS_PER_READ)]
  for (let at = IDS_PER_READ; at < ids.length; at += IDS_PER_READ) {
    batches.push(ids.slice(at, at + IDS_PER_READ))
  }
  const answers = await Promise.all(
    batches.map((dispatchIds) => api.readChatReviews({ chatSessionId, dispatchIds }))
  )
  return {
    ...answers[0],
    recorded: Object.assign({}, ...answers.map((answer) => answer.recorded))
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
    entry.ids.set(dispatchId, (entry.ids.get(dispatchId) ?? 0) + 1)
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
    if (dispatchId !== null) {
      const rows = entry.ids.get(dispatchId)! - 1
      if (rows > 0) {
        entry.ids.set(dispatchId, rows)
      } else {
        entry.ids.delete(dispatchId)
      }
    }
    if ([...chats.values()].every((chat) => chat.listeners.size === 0)) {
      unsubscribeChanges?.()
      unsubscribeChanges = null
    }
  }
}

export function chatReviewsSnapshot(chatSessionId: string): ChatReviews | null {
  return chats.get(chatSessionId)?.data ?? null
}
