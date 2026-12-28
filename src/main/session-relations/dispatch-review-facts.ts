// What the follow-up rules, the waiting list and the helper decisions read the same way from dispatch rows and
// relation records.
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import type { DispatchOpenReviewDecision } from '../../shared/session-relations/dispatch-review-types'
import type { DbHandle, DispatchOriginRow } from './session-relation-dispatch-rows'

/**
 * Whether the main session sent this dispatch: no Dispatch is named as its creator, and the chat that sent it is
 * not itself working on one.
 */
export function isMainSessionDispatch(
  db: DbHandle,
  row: Pick<DispatchOriginRow, 'creator_dispatch_id' | 'creator_orca_session_id'>
): boolean {
  if (row.creator_dispatch_id) {
    return false
  }
  return (
    !row.creator_orca_session_id ||
    db.db
      .prepare('SELECT 1 FROM dispatch_contexts WHERE assignee_orca_session_id = ? LIMIT 1')
      .get(row.creator_orca_session_id) === undefined
  )
}

/** The provider sessions that worked on a recorded dispatch: a coordinator among them is itself a worker. */
export function workerSessionsOf(relations: readonly SessionRelation[]): Set<string> {
  return new Set(relations.map((relation) => relation.child.sessionId))
}

function isUnfinished(status: string | undefined): boolean {
  return status === 'failed' || status === 'circuit_broken'
}

/**
 * Whether a follow-up took a delivery over. One marked "not decided yet" never does; one marked "needs changes"
 * always does; otherwise any follow-up that did not fail and whose start is not still unconfirmed.
 */
export function isTakenOver(input: {
  decision: DispatchOpenReviewDecision | undefined
  followUpDispatchId: string | null | undefined
  followUpStatus: string | undefined
  unconfirmed?: boolean
}): boolean {
  if (input.decision) {
    return input.decision === 'changes'
  }
  return (
    Boolean(input.followUpDispatchId) && !input.unconfirmed && !isUnfinished(input.followUpStatus)
  )
}
