// Sending one board message: the ledger entry, the send with the home directory written as `~`, and the record
// of the entries it carried. Shared by the dispatch and by sending a blocked dispatch again.
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import type { BoardDispatchResendOutcome } from '../../shared/session-relations/board-dispatch'
import { replaceHomePrefix } from '../../shared/session-relations/review-checklist-home-path'
import type {
  ReviewDispatchSegment,
  ReviewDispatchTarget
} from '../../shared/session-relations/review-checklist-board'
import type { BoardDispatchReconciler } from './board-dispatch-reconciler'
import type { ReviewChecklistDb } from './review-checklist-db'
import type { ReviewChecklistRuntime } from './review-checklist-runtime'

const MAX_SUBJECT = 500
const MAX_BODY = 200_000

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Calls the ledger without letting it break a dispatch: the message goes out whatever the ledger does. */
async function ledgerStep<T>(step: () => Promise<T>): Promise<T | undefined> {
  try {
    return await step()
  } catch (error) {
    console.warn('[orchestration-board] dispatch ledger failed:', error)
    return undefined
  }
}

export type SentMessage = { sessionId: string | null; deliveryId?: string }

/**
 * Writes one message in the ledger, sends it with the home directory written as `~`, and records its entries as
 * dispatched. Throws when the send fails; the ledger then keeps nothing that could match a later block.
 */
export async function sendMessage(
  runtime: ReviewChecklistRuntime,
  db: ReviewChecklistDb,
  tracker: BoardDispatchReconciler | null,
  target: ReviewDispatchTarget,
  message: { subject: string; text: string },
  segments: ReviewDispatchSegment[],
  now: () => number
): Promise<SentMessage> {
  const home = homedir()
  const subject = replaceHomePrefix(message.subject, home)
  const text = replaceHomePrefix(message.text, home)
  const newChat =
    tracker && target.kind === 'bot' && target.chat === 'new' ? randomUUID() : undefined
  const entry = await ledgerStep(async () =>
    tracker?.register({
      target,
      subject,
      text,
      segments,
      sessionId: newChat ?? null
    })
  )
  let sessionId: string | null
  try {
    ;({ sessionId } =
      target.kind === 'bot'
        ? await runtime.deliverToBot({
            botId: target.botId,
            chat: target.chat,
            subject,
            text,
            ...(newChat ? { sessionId: newChat } : {})
          })
        : await runtime.launchWorker({
            workspaceId: target.workspaceId,
            agent: target.agent,
            text
          }))
  } catch (error) {
    if (entry) {
      await ledgerStep(async () => tracker?.abandon(entry.id))
    }
    throw error
  }
  if (entry) {
    await ledgerStep(async () => tracker?.attachSession(entry.id, sessionId))
  }
  for (const segment of segments) {
    db.recordDispatch(segment.workspaceId, segment.entries, {
      at: now(),
      target,
      sessionId,
      checklist: segment.checklistId,
      ...(entry ? { deliveryId: entry.id } : {})
    })
  }
  return { sessionId, ...(entry ? { deliveryId: entry.id } : {}) }
}

function parseResendArgs(raw: unknown): { id: string; subject: string; text: string } | null {
  const value = typeof raw === 'object' && raw !== null ? raw : {}
  const id = 'id' in value ? value.id : undefined
  const subject = 'subject' in value ? value.subject : undefined
  const text = 'text' in value ? value.text : undefined
  return isText(id, 4096) && isText(subject, MAX_SUBJECT) && isText(text, MAX_BODY)
    ? { id, subject, text }
    : null
}

/** Sends a blocked dispatch to its original target again, with the subject and text the owner left. */
export async function resendBoardDispatch(
  runtime: ReviewChecklistRuntime | null,
  db: ReviewChecklistDb,
  tracker: BoardDispatchReconciler | null,
  raw: unknown,
  now: () => number = Date.now
): Promise<BoardDispatchResendOutcome> {
  const args = parseResendArgs(raw)
  if (!args) {
    return { ok: false, sent: 0, reason: 'invalid_arguments' }
  }
  const original = tracker?.get(args.id)
  if (!tracker || !original) {
    return { ok: false, sent: 0, reason: 'unknown_dispatch' }
  }
  if (original.mail) {
    const newId = tracker.resendMail(original.id, args.subject, args.text)
    if (!newId) {
      return { ok: false, sent: 0, reason: 'runtime_unavailable' }
    }
    await ledgerStep(() => tracker.markResent(original.id, newId))
    return {
      ok: true,
      sent: 1,
      sessionIds: original.sessionId ? [original.sessionId] : [],
      deliveryId: newId
    }
  }
  if (!runtime) {
    return { ok: false, sent: 0, reason: 'runtime_unavailable' }
  }
  let result: SentMessage
  try {
    result = await sendMessage(runtime, db, tracker, original.target, args, original.segments, now)
  } catch (error) {
    console.warn('[orchestration-board] review dispatch resend failed:', error)
    return { ok: false, sent: 0, reason: errorText(error) }
  }
  if (!result.deliveryId) {
    return { ok: false, sent: 1, reason: 'ledger_unavailable' }
  }
  await ledgerStep(() => tracker.markResent(original.id, result.deliveryId ?? ''))
  return {
    ok: true,
    sent: 1,
    sessionIds: result.sessionId ? [result.sessionId] : [],
    deliveryId: result.deliveryId
  }
}
