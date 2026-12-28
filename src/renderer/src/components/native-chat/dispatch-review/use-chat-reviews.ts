import { useCallback, useSyncExternalStore } from 'react'
import type { ChatReviews } from '../../../../../shared/session-relations/dispatch-review-types'
import { chatReviewsSnapshot, subscribeChatReviews } from './chat-reviews-store'

const NOT_SUBSCRIBED = (): void => {}

/** A local chat's waiting list, plus the record on `dispatchId` when given; null until read. */
export function useChatReviews(
  chatSessionId: string | null,
  dispatchId: string | null = null
): ChatReviews | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      chatSessionId === null
        ? NOT_SUBSCRIBED
        : subscribeChatReviews(chatSessionId, dispatchId, listener),
    [chatSessionId, dispatchId]
  )
  const snapshot = (): ChatReviews | null =>
    chatSessionId === null ? null : chatReviewsSnapshot(chatSessionId)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
