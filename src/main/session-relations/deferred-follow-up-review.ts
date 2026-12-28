// A follow-up whose start is not confirmed yet records nothing: its choice is kept, the delivery stays on the
// waiting list, and the choice is recorded once the follow-up is seen to have started.
import {
  keepDeferredReview,
  readOwnerMark,
  takeDeferredReview
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { notifyChatReviewsChanged } from './chat-reviews'
import type { FollowUpReviewPlan } from './follow-up-review'
import { settleFollowUpReview, type ReviewedFollowUp } from './follow-up-review-settle'
import { readDispatchRows, type DbHandle } from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

type Choice = { plan: NonNullable<FollowUpReviewPlan>; followUp: ReviewedFollowUp }

/** The owner's marks travel with the choice: whatever they record or undo afterwards outranks it. */
export function deferFollowUpReview(
  db: DbHandle,
  plan: NonNullable<FollowUpReviewPlan>,
  followUp: ReviewedFollowUp
): void {
  const { dispatchId, question } = plan
  const choice: Choice = {
    plan,
    followUp: {
      ...followUp,
      ownerMark: followUp.ownerMark ?? readOwnerMark(db, dispatchId),
      ...(question
        ? {
            questionOwnerMark: followUp.questionOwnerMark ?? readOwnerMark(db, question.dispatchId)
          }
        : {})
    }
  }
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
  const settled = await settleFollowUpReview(db, store, plan, followUp)
  for (const error of [settled.error, settled.question?.error]) {
    if (error) {
      console.warn(
        '[session-relations] a follow-up review was not recorded:',
        plan.dispatchId,
        error
      )
    }
  }
  notifyChatReviewsChanged()
}
