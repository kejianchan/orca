import type { DispatchReviewNote } from '../session-relations/dispatch-review-types'
import type { NativeChatMessage } from './native-chat-types'
import { nativeChatBotMessageCardOf } from './bot-cards/native-chat-bot-card-kind'

/** The delivery record or helper's open decision a row shows. */
export function nativeChatDispatchReviewOf(message: NativeChatMessage): DispatchReviewNote | null {
  for (const block of message.blocks) {
    if (block.type === 'text' && block.dispatchReview) {
      return block.dispatchReview
    }
  }
  return null
}

/** A card Orca drew into the transcript (a started worker, a saved automation): drawn even with no
 *  prose, kept when its turn folds, and never the agent speaking. */
export function isNativeChatOrcaCard(message: NativeChatMessage): boolean {
  return (
    message.agentStart === true ||
    message.automationSaved !== undefined ||
    message.waitEnded !== undefined ||
    nativeChatBotMessageCardOf(message) !== null ||
    message.automationRunNotStarted !== undefined ||
    message.botItemNote !== undefined ||
    message.orcaNotice !== undefined ||
    nativeChatDispatchReviewOf(message) !== null
  )
}
