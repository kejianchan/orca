// A blocked orchestration message as the board's ledger keeps it, and as it goes out again.
import { homedir } from 'node:os'
import type {
  BoardDispatchMail,
  BoardDispatchRecord
} from '../../shared/session-relations/board-dispatch'
import type { ReviewDispatchTarget } from '../../shared/session-relations/review-checklist-board'
import { replaceHomePrefix } from '../../shared/session-relations/review-checklist-home-path'

/** An orchestration message a hook blocked on its way into a bot's Home Chat. */
export type BlockedMail = {
  id: string
  from: string
  to: string
  type: string
  priority: string
  payload: string | null
  threadId: string | null
  subject: string
  body: string
}

/** What a resend files: the original's sender, recipient, type, priority, payload and thread, with the owner's text. */
export type ResendMailInput = {
  from: string
  to: string
  type: string
  priority?: string
  payload?: string
  threadId?: string
  subject: string
  body: string
}

/** The ledger record of one blocked message; the home directory is written as `~` in everything it keeps. */
export function blockedMailRecord(
  id: string,
  message: BlockedMail,
  context: {
    at: number
    blockedAt: number
    reason: string
    sessionId: string
    target: ReviewDispatchTarget
  }
): BoardDispatchRecord {
  const home = homedir()
  return {
    id,
    at: context.at,
    target: context.target,
    subject: replaceHomePrefix(message.subject, home),
    text: replaceHomePrefix(message.body, home),
    segments: [],
    sessionId: context.sessionId,
    status: 'blocked',
    blockedAt: context.blockedAt,
    blockReason: context.reason,
    blockedSessionId: context.sessionId,
    mail: {
      messageId: message.id,
      from: message.from,
      to: message.to,
      type: message.type,
      priority: message.priority,
      ...(message.payload ? { payload: replaceHomePrefix(message.payload, home) } : {}),
      ...(message.threadId ? { threadId: message.threadId } : {})
    }
  }
}

export function resendMailInput(
  mail: BoardDispatchMail,
  subject: string,
  body: string
): ResendMailInput {
  const home = homedir()
  return {
    from: mail.from,
    to: mail.to,
    type: mail.type,
    ...(mail.priority ? { priority: mail.priority } : {}),
    ...(mail.payload ? { payload: mail.payload } : {}),
    ...(mail.threadId ? { threadId: mail.threadId } : {}),
    subject: replaceHomePrefix(subject, home),
    body: replaceHomePrefix(body, home)
  }
}
