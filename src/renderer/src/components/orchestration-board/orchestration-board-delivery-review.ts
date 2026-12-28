// What the owner still has to see beyond a status: a delivery a follow-up continued without their say, and helpers'
// open decisions under a delivered parent.
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { BoardDispatch, BoardNode } from './orchestration-board-model'

/** The dispatch that still waits although a follow-up continued it; null when there is none. */
export function boardOpenReview(dispatches: readonly BoardDispatch[]): string | null {
  const open = dispatches.findLast(
    (dispatch) =>
      dispatch.reviewDecision === 'undecided' &&
      (dispatch.status === 'review' || dispatch.status === 'waiting')
  )
  return open?.dispatchId ?? null
}

/** How many helper decisions need the owner now: none while the parent may still answer them itself. */
export function boardPendingHelperCount(relation: SessionRelationView | undefined): number {
  const succeeded = (relation?.live ?? relation?.finalState)?.status === 'completed'
  return succeeded ? (relation?.helperDecisions?.length ?? 0) : 0
}

export function boardNodeNeedsAttention(
  node: Pick<BoardNode, 'status' | 'openReview' | 'pendingHelperCount'>
): boolean {
  return (
    node.status === 'waiting' ||
    node.status === 'review' ||
    node.status === 'failed' ||
    node.openReview !== null ||
    node.pendingHelperCount > 0
  )
}
