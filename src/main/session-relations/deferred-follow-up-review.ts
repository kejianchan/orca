// A follow-up whose start is not confirmed yet records nothing: its choice is kept, the delivery stays on the
// waiting list, and the choice is recorded once the follow-up is seen to have started.
import {
  keepDeferredReview,
  takeDeferredReview
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { notifyChatReviewsChanged } from './chat-reviews'
import { settleFollowUpReview, type FollowUpReviewPlan } from './follow-up-review'
import { readDispatchRows, type DbHandle } from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

type FollowUp = Parameters<typeof settleFollowUpReview>[3]
type Choice = { plan: NonNullable<FollowUpReviewPlan>; followUp: FollowUp }

export function deferFollowUpReview(
  db: DbHandle,
  plan: NonNullable<FollowUpReviewPlan>,
  followUp: FollowUp
): void {
  const { dispatchId } = plan
  const choice: Choice = { plan, followUp }
  keepDeferredReview(db, {
    followUpDispatchId: followUp.followUpDispatchId,
    dispatchId,
    runId: readDispatchRows(db, [dispatchId]).get(dispatchId)?.run_id ?? null,
    choice: JSON.stringify(choice)
  })
}

/** The follow-up started after all: records what it chose. Nothing happens for any other dispatch. */
export async function recordDeferredFollowUpReview(
  db: DbHandle,
  store: SessionRelationStore,
  followUpDispatchId: string
): Promise<void> {
  const kept = takeDeferredReview(db, followUpDispatchId)
  if (!kept) {
    return
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `deferFollowUpReview` writes it.
  const { plan, followUp } = JSON.parse(kept) as Choice
  const { error } = await settleFollowUpReview(db, store, plan, followUp)
  if (error) {
    console.warn('[session-relations] a follow-up review was not recorded:', plan.dispatchId, error)
  }
  notifyChatReviewsChanged()
}
