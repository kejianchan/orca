import type {
  SessionRelationManualBlock,
  SessionRelationManualPrevious,
  SessionRelationView
} from './session-relation-types'

export type SessionRelationManualEligibility =
  | { ok: true; previous: SessionRelationManualPrevious }
  | { ok: false; reason: SessionRelationManualBlock }

/**
 * Whether a person may mark this dispatch completed on the board, judged by its real state (any existing mark is
 * ignored). Only a dispatch that can no longer change qualifies: failed or stopped, a finished report that still waits
 * on the user, or an archived record; an open dispatch would later settle on its own and the mark would hide that.
 */
export function sessionRelationManualEligibility(
  relation: Pick<SessionRelationView, 'live' | 'finalState'>
): SessionRelationManualEligibility {
  const live = relation.live
  if (live) {
    switch (live.status) {
      case 'pending':
        return { ok: false, reason: 'pending' }
      case 'dispatched':
        return { ok: false, reason: live.pendingQuestion ? 'question' : 'running' }
      case 'completed':
        return live.awaiting
          ? { ok: true, previous: { status: 'completed', awaiting: live.awaiting } }
          : { ok: false, reason: 'completed' }
      case 'failed':
      case 'circuit_broken': {
        const failureReason = live.failureReason ?? relation.finalState?.failureReason
        return {
          ok: true,
          previous: { status: live.status, ...(failureReason ? { failureReason } : {}) }
        }
      }
    }
  }
  const final = relation.finalState
  if (final) {
    if (final.status === 'completed') {
      return final.awaiting
        ? { ok: true, previous: { status: 'completed', awaiting: final.awaiting } }
        : { ok: false, reason: 'completed' }
    }
    return {
      ok: true,
      previous: {
        status: final.status,
        ...(final.failureReason ? { failureReason: final.failureReason } : {})
      }
    }
  }
  return { ok: true, previous: { status: 'archived' } }
}
