import type {
  SessionRelationAwaiting,
  SessionRelationManualBlock,
  SessionRelationManualPrevious,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import { sessionRelationManualEligibility } from '../../../../shared/session-relations/session-relation-manual-state'
import type { BoardStatus } from './orchestration-board-model'
import { boardStopReason } from './orchestration-board-stop-reason'

/** A person marked the dispatch completed on the board; `previous` is what it showed before. */
export type BoardManualMark = {
  markedAt: number
  previous: SessionRelationManualPrevious
}

/**
 * Whether the board offers "mark as completed" for a dispatch: null = it may be marked; `completed` = it already is
 * (nothing to offer); the other reasons say why it cannot be marked yet. Not consulted while a manual mark exists.
 */
export type BoardManualBlock = SessionRelationManualBlock | null

/** How one dispatch reads on the board. */
export type DerivedStatus = {
  status: BoardStatus
  circuitBroken: boolean
  failureReason: string | null
  pendingQuestion: string | null
  endedAt: number | null
  manual: BoardManualMark | null
}

function completedStatus(awaiting: SessionRelationAwaiting | undefined): BoardStatus {
  return awaiting === 'review' ? 'review' : awaiting === 'reply' ? 'waiting' : 'completed'
}

/**
 * A manual mark from the board wins over everything: the dispatch reads completed, while the failure reason and end
 * time it had stay on the result for the drawer to show. Otherwise live dispatch state wins while the row exists; the
 * kept final state covers it after retirement; neither means archived. A completed dispatch whose report declared it
 * waits on the user reads as `review` or `waiting`.
 */
export function deriveBoardStatus(relation: SessionRelationView): DerivedStatus {
  const real = deriveRealStatus(relation)
  const mark = relation.manualState
  if (!mark) {
    return real
  }
  return {
    ...real,
    status: 'completed',
    pendingQuestion: null,
    manual: { markedAt: mark.markedAt, previous: mark.previous }
  }
}

/** The board status a manual mark replaced, for the drawer's "was" text and timeline. */
export function boardManualPreviousStatus(previous: SessionRelationManualPrevious): BoardStatus {
  switch (previous.status) {
    case 'failed':
      return boardStopReason(previous.failureReason) ? 'stopped' : 'failed'
    case 'circuit_broken':
      return 'failed'
    case 'completed':
      return completedStatus(previous.awaiting)
    case 'archived':
      return 'archived'
  }
}

/** Whether "mark as completed" applies to the dispatch, judged by its real state. */
export function boardManualBlock(relation: SessionRelationView): BoardManualBlock {
  const eligibility = sessionRelationManualEligibility(relation)
  return eligibility.ok ? null : eligibility.reason
}

function deriveRealStatus(relation: SessionRelationView): DerivedStatus {
  const live = relation.live
  if (live) {
    const pendingQuestion = live.pendingQuestion ?? null
    switch (live.status) {
      case 'pending':
        return base('pending', pendingQuestion)
      case 'dispatched':
        return base(pendingQuestion ? 'waiting' : 'running', pendingQuestion)
      case 'completed':
        return { ...base(completedStatus(live.awaiting), null), endedAt: live.endedAt ?? null }
      case 'failed':
      case 'circuit_broken': {
        const failureReason = live.failureReason ?? relation.finalState?.failureReason ?? null
        return {
          ...base(settledFailureStatus(live.status, failureReason), null),
          circuitBroken: live.status === 'circuit_broken',
          failureReason,
          endedAt: live.endedAt ?? null
        }
      }
    }
  }
  const final = relation.finalState
  if (final) {
    return final.status === 'completed'
      ? { ...base(completedStatus(final.awaiting), null), endedAt: final.endedAt }
      : {
          ...base(settledFailureStatus(final.status, final.failureReason ?? null), null),
          circuitBroken: final.status === 'circuit_broken',
          failureReason: final.failureReason ?? null,
          endedAt: final.endedAt
        }
  }
  return base('archived', null)
}

/** A dispatch the main session stopped or abandoned reads `stopped`; a tripped circuit breaker is always a failure. */
function settledFailureStatus(
  status: 'failed' | 'circuit_broken',
  failureReason: string | null
): BoardStatus {
  return status === 'failed' && boardStopReason(failureReason) ? 'stopped' : 'failed'
}

function base(status: BoardStatus, pendingQuestion: string | null): DerivedStatus {
  return {
    status,
    circuitBroken: false,
    failureReason: null,
    pendingQuestion,
    endedAt: null,
    manual: null
  }
}
