// The Orchestration Board's ledger of review checklist dispatches: what it sent, where, and whether a hook
// blocked it on arrival, so the owner hears about a blocked dispatch and can send it again.
import type {
  ReviewDispatchOutcome,
  ReviewDispatchSegment,
  ReviewDispatchTarget
} from './review-checklist-board'

export type BoardDispatchStatus = 'sent' | 'blocked' | 'resent' | 'dismissed'

export type BoardDispatchRecord = {
  /** `bd_<…>`. */
  id: string
  at: number
  target: ReviewDispatchTarget
  subject: string
  /** The whole message as sent, with the home directory already written as `~`. */
  text: string
  /** The workspace, checklist and entries it carried. */
  segments: ReviewDispatchSegment[]
  /** The chat that took it; null until known. */
  sessionId: string | null
  status: BoardDispatchStatus
  blockedAt?: number
  /** The hook's own words. */
  blockReason?: string
  /** The Orca session the blocked input was stored under. */
  blockedSessionId?: string
  /** The dispatch that sent this one again. */
  resentAs?: string
  /**
   * Set when the record is an orchestration message a hook blocked on its way into a bot's Home Chat, not a board
   * dispatch (absent on those, and on records saved before this existed). Then `target` is that bot's home chat,
   * `subject` and `text` are the message's subject and body with the home directory written as `~`, and `sessionId`
   * is the chat it was blocked in. A resend inserts a new message with this `from`, `to` and `type`.
   */
  mail?: BoardDispatchMail
}

/** The orchestration message behind a blocked-mail record. */
export type BoardDispatchMail = {
  /** The blocked message's id (`msg_…`). */
  messageId: string
  /** The sender's handle. */
  from: string
  /** The mailbox it was addressed to. */
  to: string
  /** Its message type, e.g. `worker_done`. */
  type: string
  /** Its priority; absent on records saved before this was kept. */
  priority?: string
  /** Its payload with the home directory written as `~`; absent when it had none. */
  payload?: string
  /** Its thread, when it had one. */
  threadId?: string
}

/** What the window hears when a dispatch was blocked (`aiVault:boardDispatchBlocked`). */
export type BoardDispatchBlockedEvent = {
  id: string
  /** The bot's name, or the agent a worker runs. */
  targetName: string
  subject: string
  reason: string
  /** Blocked orchestration message only: the sender's handle. */
  from?: string
  /** Blocked orchestration message only: its id (`msg_…`). */
  messageId?: string
}

export const BOARD_DISPATCH_BLOCKED_CHANNEL = 'aiVault:boardDispatchBlocked'

export type BoardDispatchResendArgs = {
  /** The blocked dispatch to send again. */
  id: string
  /** The conversation name of a new bot chat. */
  subject: string
  /** The whole message, as the owner left it. */
  text: string
}

export type BoardDispatchResendOutcome =
  | (Extract<ReviewDispatchOutcome, { ok: true }> & { deliveryId: string })
  | Extract<ReviewDispatchOutcome, { ok: false }>

export type BoardDispatchDismissResult = { ok: true; found: boolean }
