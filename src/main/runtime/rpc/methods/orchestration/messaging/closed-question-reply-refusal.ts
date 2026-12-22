import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { QuestionRow } from '../../../../orchestration/db/orchestration-records'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { reportFollowUpAction } from '../../../../orchestration/workers/reports/report-follow-up-action'
import { formatClosedQuestionReplyRefusal } from '../../../../../../shared/orchestration/mailbox/orchestration-report-follow-up'
import { unacceptedAwaiting } from '../../../../../session-relations/session-relation-accept'

/**
 * A question its worker asked before the Dispatch finished was closed with it, so an answer would reach nobody. Says
 * what to do instead: give the worker more work, or record the user's acceptance when the report waits on it.
 */
export function refuseClosedQuestion(db: OrchestrationDb, question: QuestionRow): void {
  if (question.status !== 'closed') {
    return
  }
  const dispatchId = question.dispatch_id
  const followUp = reportFollowUpAction(db, dispatchId)
  const awaiting = unacceptedAwaiting(db, dispatchId)
  throw new OrchestrationError(
    'dispatch_inactive',
    formatClosedQuestionReplyRefusal(question.message_id, dispatchId, followUp, awaiting),
    {
      effectsApplied: false,
      dispatchId,
      ...(followUp ? { followUp } : {}),
      ...(awaiting ? { awaiting } : {})
    }
  )
}
