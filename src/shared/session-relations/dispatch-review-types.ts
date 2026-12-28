// The owner's say on a delivery beyond a formal acceptance, the waiting list the chat shows, and the rows Orca
// writes into a chat about them.
import type { NativeChatBotCardFields } from '../native-chat/bot-cards/native-chat-bot-card-fields'
import type { SessionRelationAcceptance, SessionRelationAwaiting } from './session-relation-types'

/** What a follow-up says about the delivery it continues (`send --review`). */
export const DISPATCH_REVIEW_DECISIONS = ['accepted', 'changes', 'undecided'] as const
export type DispatchReviewDecision = (typeof DISPATCH_REVIEW_DECISIONS)[number]

/** A decision kept without an acceptance record. */
export type DispatchOpenReviewDecision = Exclude<DispatchReviewDecision, 'accepted'>

export function isDispatchOpenReviewDecision(value: unknown): value is DispatchOpenReviewDecision {
  return value === 'changes' || value === 'undecided'
}

/** What a follow-up's receipt says Orca recorded about the delivery it continues. */
export type FollowUpReviewReceipt = {
  dispatchId: string
  recorded: 'accepted' | 'answered' | DispatchOpenReviewDecision | null
  /** Why nothing was recorded. */
  error?: string
  /** Removes a recorded acceptance. */
  undoCommand?: string
  /** Records by hand what Orca could not. */
  recordCommand?: string
  /** A newer question of the same chain, which waited beside the delivery above. */
  question?: Omit<FollowUpReviewReceipt, 'question' | 'note'>
  /** With `question`: which of the two the follow-up recorded. */
  note?: string
}

/** A main chat's finished dispatch that still waits on the owner. */
export type PendingReview = {
  dispatchId: string
  title: string
  awaiting: SessionRelationAwaiting
  /** The Orca chat that sent the dispatch. */
  chatSessionId: string
  reportPath: string | null
  endedAt: number
}

export type PendingReviewList = {
  own: PendingReview[]
  /** Other chats' items; only for a bot's Home Chat. */
  others: PendingReview[]
  moreOthers: number
}

/** A helper's decision nobody answered yet. */
export type HelperDecision = {
  dispatchId: string
  title: string
  body: string
  reportPath: string | null
  endedAt: number
}

/**
 * The structured half of a status row Orca writes into a chat. The row never changes: whether it still holds is read
 * from the dispatch's acceptance (`ChatReviews.recorded`).
 */
export type DispatchReviewNote = {
  dispatchId: string
  /** `accepted`/`answered`: an acceptance recorded at `at`. `changes`: the owner asked for changes, a fact
   *  with no state to read or undo. `needs_you`: a helper's open decision. */
  kind: 'accepted' | 'answered' | 'changes' | 'needs_you'
  title: string
  at: number
  /** On `needs_you`: what is asked, on one line; absent on rows written before it was kept. */
  detail?: string
  /** Where it was recorded, when that is not this chat. */
  sourceChat?: { chatId: string; home?: true }
}

/** A text block's cards: bot ones, and a delivery record or helper's open decision (`text` is the fallback). */
export type NativeChatTextCardFields = NativeChatBotCardFields & {
  dispatchReview?: DispatchReviewNote
}

/** What one chat's review UI reads. */
export type ChatReviews = PendingReviewList & {
  /** The acceptance on each asked dispatch as it stands; null when there is none. */
  recorded: Record<string, SessionRelationAcceptance | null>
}

export type ChatReviewsArgs = { chatSessionId: string; dispatchIds?: string[] }

export const CHAT_REVIEWS_CHANGED_CHANNEL = 'aiVault:chatReviewsChanged'

const MAX_ID_LENGTH = 256
const MAX_ASKED_IDS = 500

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

/** The IPC payload, checked: the renderer is not trusted to send a well-formed one. */
export function parseChatReviewsArgs(args: unknown): ChatReviewsArgs | null {
  if (typeof args !== 'object' || args === null || !('chatSessionId' in args)) {
    return null
  }
  const { chatSessionId } = args
  const asked = 'dispatchIds' in args ? args.dispatchIds : undefined
  if (!isId(chatSessionId)) {
    return null
  }
  return {
    chatSessionId,
    ...(Array.isArray(asked) ? { dispatchIds: asked.slice(0, MAX_ASKED_IDS).filter(isId) } : {})
  }
}
