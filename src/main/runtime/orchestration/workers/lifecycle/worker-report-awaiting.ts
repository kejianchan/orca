import type { OrchestrationDb } from '../../db/orchestration-db'
import type { WorkerReportOutcome } from '../../db/orchestration-records'

/**
 * What a worker report still waits on, or undefined when it waits on nobody. Only finished work can wait on the
 * user, so a failed report never does and an unknown value is ignored rather than refused. A question the worker
 * asked and nobody answered yet outranks what the report declared: the user owes an answer, so the dispatch waits on
 * a reply whatever the worker said. The question is read before the settlement closes it — afterwards nothing but a
 * later question is open.
 */
export function reportAwaiting(
  db: OrchestrationDb,
  dispatchId: string,
  outcome: WorkerReportOutcome,
  declared: unknown,
  onLog: (message: string) => void
): unknown {
  if (outcome !== 'succeeded') {
    return undefined
  }
  if (!db.questions.hasPendingQuestion(dispatchId)) {
    return declared
  }
  if (declared !== 'reply') {
    onLog(`Dispatch ${dispatchId} has an unanswered question; its report waits on a reply`)
  }
  return 'reply'
}
