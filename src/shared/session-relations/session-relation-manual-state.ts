import type {
  SessionRelationAcceptBlock,
  SessionRelationAwaiting,
  SessionRelationManualBlock,
  SessionRelationManualPrevious,
  SessionRelationView
} from './session-relation-types'

export type SessionRelationManualEligibility =
  | { ok: true; previous: SessionRelationManualPrevious }
  | { ok: false; reason: SessionRelationManualBlock }

/**
 * Whether a person may mark this dispatch completed on the board, judged by its real state (any existing mark is
 * ignored). Only a dispatch that can no longer change qualifies: failed or stopped, or an archived record; an open
 * dispatch would later settle on its own and the mark would hide that. A finished report that still waits on the user
 * is closed by a formal acceptance instead (`awaiting`).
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
        return { ok: false, reason: live.awaiting ? 'awaiting' : 'completed' }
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
      return { ok: false, reason: final.awaiting ? 'awaiting' : 'completed' }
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

export type SessionRelationAcceptEligibility =
  | { ok: true; awaiting: SessionRelationAwaiting }
  | { ok: false; reason: SessionRelationAcceptBlock }

/**
 * Whether the user may formally accept this dispatch, judged by its real state: only a completed dispatch whose report
 * declared it waits on review or a reply. Live state wins while the dispatch row exists; the kept final state covers it
 * after retirement, so a dispatch can still be accepted after the 24-hour cleanup.
 */
export function sessionRelationAcceptEligibility(
  relation: Pick<SessionRelationView, 'live' | 'finalState'>
): SessionRelationAcceptEligibility {
  const live = relation.live
  if (live) {
    switch (live.status) {
      case 'pending':
        return { ok: false, reason: 'pending' }
      case 'dispatched':
        return { ok: false, reason: live.pendingQuestion ? 'question' : 'running' }
      case 'completed':
        return live.awaiting
          ? { ok: true, awaiting: live.awaiting }
          : { ok: false, reason: 'not_awaiting' }
      case 'failed':
      case 'circuit_broken':
        return { ok: false, reason: 'failed' }
    }
  }
  const final = relation.finalState
  if (!final) {
    return { ok: false, reason: 'unknown' }
  }
  if (final.status !== 'completed') {
    return { ok: false, reason: 'failed' }
  }
  return final.awaiting
    ? { ok: true, awaiting: final.awaiting }
    : { ok: false, reason: 'not_awaiting' }
}
