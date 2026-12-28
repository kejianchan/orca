import { nativeChatDispatchReviewOf } from '../../../../../shared/native-chat/native-chat-orca-card'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import {
  NativeChatDispatchReviewRow,
  NativeChatReviewReminderRow
} from './NativeChatDispatchReviewRow'

/** Orca's one-line rows about deliveries; null for every other message. */
export function nativeChatReviewLine(message: NativeChatMessage): React.JSX.Element | null {
  if (message.orcaNotice === 'review-reminder') {
    return <NativeChatReviewReminderRow />
  }
  const note = message.role === 'system' ? nativeChatDispatchReviewOf(message) : null
  return note ? <NativeChatDispatchReviewRow note={note} /> : null
}
