// A follow-up to a finished worker that still waits on the owner says what the owner made of that delivery, and
// Orca records it once the follow-up has started.
import type { DispatchReviewDecision } from '../../shared/session-relations/dispatch-review-types'
import type { SessionRelationAwaiting } from '../../shared/session-relations/session-relation-types'
import { chainBackFrom, isOpenDelivery, readDeliveryFacts } from './delivery-chain'
import { isMainSessionDispatch } from './dispatch-review-facts'
import { isRemoteDispatch } from './session-relation-accept'
import { awaitingOf, readDispatchOriginRows, type DbHandle } from './session-relation-dispatch-rows'

export { settleFollowUpReview } from './follow-up-review-settle'

export { readReviewDecisions } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'

export type ReviewDecision = DispatchReviewDecision

export type FollowUpReviewPlan = {
  dispatchId: string
  awaiting: SessionRelationAwaiting
  decision: ReviewDecision
  /** A newer question of the same chain that waits beside the result `dispatchId` names. */
  question?: { dispatchId: string; decision: Exclude<ReviewDecision, 'changes'> }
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
  return `Dispatch ${dispatchId} still waits for your owner's acceptance, so say what they made of it. Nothing was sent. Send again with one of: --review accepted (they accepted it), --review changes (they want changes), --review undecided (they have not decided). Never infer approval. If a later question of its chain also waits, --review records only the one you send to.`
}

type OpenDelivery = { dispatchId: string; awaiting: SessionRelationAwaiting }

/** The chain's deliveries this follow-up may speak about, newest first. */
function openDeliveries(db: DbHandle, latestDispatchId: string): OpenDelivery[] {
  const chain = chainBackFrom(db, latestDispatchId)
  const facts = readDeliveryFacts(db, chain)
  const open = chain.filter((id) => isOpenDelivery(facts, id))
  const rows = readDispatchOriginRows(db, open)
  return open.flatMap((dispatchId) => {
    const row = rows.get(dispatchId)
    const awaiting = row ? awaitingOf(row) : undefined
    return row &&
      awaiting &&
      !isRemoteDispatch(db, dispatchId, row.run_id) &&
      isMainSessionDispatch(db, row)
      ? [{ dispatchId, awaiting }]
      : []
  })
}

/**
 * Read only, before anything is sent. `dispatchId` is the latest dispatch of the chain being continued and
 * `addressed` the one the sender named. What is said lands on the newest result of that chain that still waits on
 * review, past failed follow-ups and silent ones; with none, on the newest question. With both, `addressed` picks.
 */
export function checkFollowUpReview(
  db: DbHandle,
  input: { dispatchId: string; addressed?: string; review?: ReviewDecision; sender: FollowUpSender }
): FollowUpReviewCheck {
  const { review, sender } = input
  const open = openDeliveries(db, input.dispatchId)
  const target = open.find((item) => item.awaiting === 'review') ?? open[0]
  if (!target) {
    return review
      ? {
          ok: false,
          code: 'review_not_applicable',
          message: reviewNotApplicable(input.dispatchId)
        }
      : { ok: true, plan: null }
  }
  const { dispatchId, awaiting } = target
  if (!review && sender === 'agent' && awaiting === 'review') {
    return { ok: false, code: 'review_required', message: reviewRequired(dispatchId) }
  }
  // Work that goes on after a question means the owner answered it, unless the sender says otherwise.
  const said = review ?? (sender === 'agent' ? 'accepted' : 'undecided')
  // A result and a newer question both waiting: what is said belongs to the one the follow-up is sent to (any
  // other dispatch of the chain counts as the result), and the other keeps waiting.
  const asked = open.slice(0, open.indexOf(target)).find((item) => item.awaiting === 'reply')
  const toQuestion = asked?.dispatchId === (input.addressed ?? input.dispatchId)
  const decision = toQuestion ? 'undecided' : said
  const answer = toQuestion && said !== 'undecided' ? 'accepted' : 'undecided'
  return {
    ok: true,
    plan: {
      dispatchId,
      awaiting,
      decision,
      ...(asked ? { question: { dispatchId: asked.dispatchId, decision: answer } } : {})
    }
  }
}
