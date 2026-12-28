// What the owner still has to see beyond a status: a delivery a follow-up continued without their say, and helpers'
// open decisions under a delivered parent.
import type {
  SessionRelationHelperDecision,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import type { BoardDispatch, BoardNode } from './orchestration-board-model'

/**
 * The dispatch that still waits although a follow-up continued it; null when there is none. `history` holds the
 * records behind `dispatches`, in the same order.
 */
export function boardOpenReview(
  dispatches: readonly BoardDispatch[],
  history: readonly SessionRelationView[]
): string | null {
  const open = dispatches.findLast(
    (dispatch, index) =>
      (dispatch.status === 'review' || dispatch.status === 'waiting') &&
      (dispatch.reviewDecision === 'undecided' ||
        // The latest dispatch's own status already says it waits.
        (history[index]?.stillWaiting === true && index < dispatches.length - 1))
  )
  return open?.dispatchId ?? null
}

/**
 * The helpers' open decisions under a conversation, and how many need the owner now: none while the parent may
 * still answer them itself. A delivery whose follow-up failed or stopped keeps its own.
 */
export function boardHelperDecisions(history: readonly SessionRelationView[]): {
  helperDecisions: SessionRelationHelperDecision[]
  pendingHelperCount: number
} {
  const latest = history.at(-1)
  const source = history.findLast(
    (relation) => (relation === latest || relation.stillWaiting) && relation.helperDecisions?.length
  )
  const helperDecisions = source?.helperDecisions ?? []
  const status = (latest?.live ?? latest?.finalState)?.status
  const delivered =
    source === latest ? status === 'completed' : status === 'failed' || status === 'circuit_broken'
  return { helperDecisions, pendingHelperCount: delivered ? helperDecisions.length : 0 }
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
