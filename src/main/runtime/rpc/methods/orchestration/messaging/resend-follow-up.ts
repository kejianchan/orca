import { receivesMailWhole } from '../../../../orchestration/db/dispatch-context/worker-follow-up-lineage'
import {
  prepareResendReview,
  recordFollowUpReview,
  type PreparedFollowUpReview
} from './follow-up-review-send'
import { startWorkerFollowUp, type WorkerFollowUpOutcome } from './worker-follow-up'

// The Task only points at the mail, which the follow-up's mailbox holds however much there is.
const FOLLOW_UP_TASK = {
  subject: 'New messages',
  body: 'You have new orchestration messages. Read them with the `check` command above, then continue.'
}

// A chat is handed each message whole right after this Task, one at a time.
const CHAT_FOLLOW_UP_TASK = {
  subject: 'New messages',
  body: 'You have new orchestration messages. They arrive next, one at a time; act on each.'
}

/** A late answer settles the reply its question's dispatch waited on: recording "undecided" would keep it in the
 *  owner's reminders. Nothing is recorded for it, so the follow-up takes it over once it starts. */
function withoutAnswered(
  review: PreparedFollowUpReview | null,
  answered: string | undefined
): PreparedFollowUpReview | null {
  if (!review || !answered) {
    return review
  }
  const { plan } = review
  if (plan.dispatchId === answered && plan.awaiting === 'reply') {
    return null
  }
  if (plan.question?.dispatchId !== answered) {
    return review
  }
  const { question: _answered, ...rest } = plan
  return { ...review, plan: rest }
}

/** The follow-up Orca starts for mail a finished worker never read. Nobody said what the owner made of its
 *  delivery, so a delivery that waits on them keeps waiting. */
export async function startResendFollowUp(
  args: Omit<Parameters<typeof startWorkerFollowUp>[0], 'message'>
): Promise<WorkerFollowUpOutcome> {
  const { latest } = args.plan
  const review = withoutAnswered(prepareResendReview(args.db, latest.id), args.answersDispatch)
  const outcome = await startWorkerFollowUp({
    ...args,
    message: receivesMailWhole(latest.assignee_handle) ? CHAT_FOLLOW_UP_TASK : FOLLOW_UP_TASK
  })
  if (review && outcome.kind === 'started') {
    await recordFollowUpReview(args.ctx, review, {
      receipt: outcome.receipt,
      title: FOLLOW_UP_TASK.subject
    })
  }
  return outcome
}
