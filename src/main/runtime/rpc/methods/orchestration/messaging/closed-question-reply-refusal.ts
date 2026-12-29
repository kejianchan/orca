import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type {
  DispatchContextRow,
  QuestionRow
} from '../../../../orchestration/db/orchestration-records'
import {
  isReplaced,
  reportedCleanly
} from '../../../../orchestration/db/dispatch-context/answered-worker-continuation'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { reportFollowUpAction } from '../../../../orchestration/workers/reports/report-follow-up-action'
import {
  formatAcceptNext,
  formatClosedQuestionReplyRefusal,
  formatReportFollowUpCommand,
  type FinishedDispatchAwaiting,
  type ReportFollowUpAction
} from '../../../../../../shared/orchestration/mailbox/orchestration-report-follow-up'
import { unacceptedAwaiting } from '../../../../../session-relations/session-relation-accept'

/**
 * Refuses a reply to a closed question where the answer would reach nobody (the caller decides which those are). Says
 * what to do instead: give the worker more work, or record the user's acceptance when the report waits on it. Once the
 * Task moved on, the next step is its current attempt, never the worker that asked.
 */
export function refuseClosedQuestion(db: OrchestrationDb, question: QuestionRow): void {
  if (question.status !== 'closed') {
    return
  }
  const dispatchId = question.dispatch_id
  const asked = db.dispatches.getDispatchContextById(dispatchId)
  const movedOn = asked && isReplaced(db, asked) ? asked : undefined
  const followUp = movedOn
    ? currentAttemptAction(db, movedOn)
    : reportFollowUpAction(db, dispatchId)
  const awaiting = unacceptedAwaiting(db, dispatchId)
  throw new OrchestrationError(
    'dispatch_inactive',
    movedOn
      ? formatMovedOnRefusal(question.message_id, movedOn, followUp, awaiting)
      : formatClosedQuestionReplyRefusal(question.message_id, dispatchId, followUp, awaiting),
    {
      effectsApplied: false,
      dispatchId,
      ...(followUp ? { followUp } : {}),
      ...(awaiting ? { awaiting } : {})
    }
  )
}

/** How to reach the Task's newer attempt; undefined when it has no row here (a paired server's). */
function currentAttemptAction(
  db: OrchestrationDb,
  asked: DispatchContextRow
): ReportFollowUpAction | undefined {
  const current = db.dispatches.getDispatchContext(asked.task_id)
  if (!current || current.id === asked.id) {
    return undefined
  }
  return (
    reportFollowUpAction(db, current.id) ?? { kind: 'send', dispatchId: current.id, active: true }
  )
}

function formatMovedOnRefusal(
  questionId: string,
  asked: DispatchContextRow,
  action: ReportFollowUpAction | undefined,
  awaiting: FinishedDispatchAwaiting | undefined
): string {
  // 'information' answers a bot request's report; reportFollowUpAction never returns it for a Dispatch.
  const next =
    action && action.kind !== 'information'
      ? `To reach its current attempt: ${formatReportFollowUpCommand(action)}.`
      : `To find its current attempt: orca orchestration dispatch-show --task ${asked.task_id}.`
  const accept = awaiting ? ` ${formatAcceptNext(asked.id, awaiting)}` : ''
  return `Question ${questionId} was closed when Dispatch ${asked.id} finished, and its task has since moved on from that worker, so nothing was sent. ${next}${accept}`
}

/** Whether the Run's late answer still reaches the worker: it reported cleanly and its Task has not moved on. */
export function lateAnswerReachesWorker(db: OrchestrationDb, dispatchId: string): boolean {
  const asked = db.dispatches.getDispatchContextById(dispatchId)
  return asked !== undefined && reportedCleanly(db, dispatchId) && !isReplaced(db, asked)
}
