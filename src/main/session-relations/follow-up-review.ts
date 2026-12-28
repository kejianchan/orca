// A follow-up to a finished worker that still waits on the owner says what the owner made of that delivery, and
// Orca records it once the follow-up has started.
import type {
  DispatchReviewDecision,
  FollowUpReviewReceipt
} from '../../shared/session-relations/dispatch-review-types'
import type { SessionRelationAwaiting } from '../../shared/session-relations/session-relation-types'
import {
  readOwnerMark,
  recordReviewDecision
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { chainBackFrom, isOpenDelivery, readDeliveryFacts } from './delivery-chain'
import { isMainSessionDispatch } from './dispatch-review-facts'
import { acceptSessionRelationDispatch, isRemoteDispatch } from './session-relation-accept'
import {
  awaitingOf,
  readDispatchOriginRows,
  readDispatchRows,
  type DbHandle
} from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

export { readReviewDecisions } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'

export type ReviewDecision = DispatchReviewDecision

export type FollowUpReviewPlan = {
  dispatchId: string
  awaiting: SessionRelationAwaiting
  decision: ReviewDecision
} | null

/** `agent` must state a decision; a person's message and Orca's own resend count as not decided yet. */
export type FollowUpSender = 'agent' | 'person' | 'orca'

export type FollowUpReviewCheck =
  | { ok: true; plan: FollowUpReviewPlan }
  | { ok: false; code: 'review_required' | 'review_not_applicable'; message: string }

export function reviewNotApplicable(dispatchId: string): string {
  return `--review says what your owner made of a delivery that waits on them, and dispatch ${dispatchId} has none (it is not your owner's finished, waiting delivery). Nothing was sent; send again without --review.`
}

function reviewRequired(dispatchId: string): string {
  return `Dispatch ${dispatchId} still waits for your owner's acceptance, so say what they made of it. Nothing was sent. Send again with one of: --review accepted (they accepted it), --review changes (they want changes), --review undecided (they have not decided). Never infer approval.`
}

/**
 * Read only, before anything is sent. `dispatchId` is the latest dispatch of the chain being continued; what is
 * said lands on the newest delivery of that chain that still waits, past failed follow-ups and silent ones.
 */
export function checkFollowUpReview(
  db: DbHandle,
  input: { dispatchId: string; review?: ReviewDecision; sender: FollowUpSender }
): FollowUpReviewCheck {
  const { review, sender } = input
  const chain = chainBackFrom(db, input.dispatchId)
  const facts = readDeliveryFacts(db, chain)
  const dispatchId = chain.find((id) => isOpenDelivery(facts, id))
  const row = dispatchId ? readDispatchOriginRows(db, [dispatchId]).get(dispatchId) : undefined
  const awaiting = row ? awaitingOf(row) : undefined
  if (
    !dispatchId ||
    !row ||
    !awaiting ||
    isRemoteDispatch(db, dispatchId, row.run_id) ||
    !isMainSessionDispatch(db, row)
  ) {
    return review
      ? {
          ok: false,
          code: 'review_not_applicable',
          message: reviewNotApplicable(input.dispatchId)
        }
      : { ok: true, plan: null }
  }
  if (!review && sender === 'agent' && awaiting === 'review') {
    return { ok: false, code: 'review_required', message: reviewRequired(dispatchId) }
  }
  // Work that goes on after a question means the owner answered it, unless the sender says otherwise.
  const decision = review ?? (sender === 'agent' ? 'accepted' : 'undecided')
  return { ok: true, plan: { dispatchId, awaiting, decision } }
}

/** Loaded on call to keep the chat host out of this rule; a row that cannot be written costs only the row. */
async function showChangesRequested(db: DbHandle, dispatchId: string, at: number): Promise<void> {
  try {
    const { noteChangesRequested } = await import('./review-chat-lines')
    await noteChangesRequested(db, dispatchId, at)
  } catch (error) {
    console.warn('[session-relations] could not show requested changes in their chat:', error)
  }
}

/** After the follow-up started. A failed record never throws: the follow-up stands. */
export async function settleFollowUpReview(
  db: DbHandle,
  store: SessionRelationStore,
  plan: FollowUpReviewPlan,
  followUp: {
    followUpDispatchId: string
    followUpTitle: string
    by: string
    /** The chat that sent the follow-up, where the record is also shown. */
    chatSessionId?: string
    /** `readOwnerMark` as it was when the follow-up was sent. */
    ownerMark?: number
  },
  now: number = Date.now()
): Promise<{ recorded: FollowUpReviewReceipt['recorded']; error?: string; ownerActed?: true }> {
  if (!plan) {
    return { recorded: null }
  }
  const { dispatchId, awaiting, decision } = plan
  try {
    if (followUp.ownerMark !== undefined && readOwnerMark(db, dispatchId) !== followUp.ownerMark) {
      return {
        recorded: null,
        ownerActed: true,
        error:
          'Your owner recorded or undid this delivery after the follow-up was sent, so it was left as they have it.'
      }
    }
    if (decision === 'undecided' || (decision === 'changes' && awaiting === 'review')) {
      const row = readDispatchRows(db, [dispatchId]).get(dispatchId)
      if (!row) {
        return { recorded: null, error: `Dispatch ${dispatchId} was not found.` }
      }
      recordReviewDecision(db, dispatchId, row.run_id, decision, now)
      await store.setReviewDecisions([{ dispatchId, reviewDecision: decision }])
      if (decision === 'changes') {
        await showChangesRequested(db, dispatchId, now)
      }
      return { recorded: decision }
    }
    const note =
      awaiting === 'review'
        ? `随续派「${followUp.followUpTitle}」记录`
        : `随续派「${followUp.followUpTitle}」自动记录`
    const result = await acceptSessionRelationDispatch(
      db,
      store,
      {
        dispatchId,
        accepted: true,
        note,
        by: followUp.by,
        source: 'cli',
        ...(followUp.chatSessionId
          ? { chat: { sessionId: followUp.chatSessionId, agent: true } }
          : {})
      },
      now
    )
    if (!result.ok) {
      return { recorded: null, error: `It could not be recorded (${result.reason}).` }
    }
    // Someone else's record stays as it is.
    return result.duplicate ? { recorded: null } : { recorded: result.acceptance?.kind ?? null }
  } catch (error) {
    return { recorded: null, error: error instanceof Error ? error.message : String(error) }
  }
}
