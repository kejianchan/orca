import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'
import type {
  SessionRelationAcceptance,
  SessionRelationAwaiting,
  SessionRelationManualBlock,
  SessionRelationManualPrevious,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import {
  sessionRelationAcceptEligibility,
  sessionRelationManualEligibility
} from '../../../../shared/session-relations/session-relation-manual-state'
import type { BoardStatus } from './orchestration-board-model'
import type {
  BoardInheritedAcceptance,
  BoardParentSettlement
} from './orchestration-board-parent-settlement'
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

/**
 * A dispatch that finished waiting on the user (review or reply) whose linked bot items are all closed, with no
 * acceptance record: the board reads it closed. `outcome` is `done` when every item is done, `canceled` when every item is canceled, `closed` for a mix.
 * `previous` is what it showed before.
 */
export type BoardItemClosure = {
  outcome: 'done' | 'canceled' | 'closed'
  previous: 'review' | 'waiting'
}

/**
 * What took a dispatch off a person's list even though the dispatch itself still waits on them. The single place that
 * decides it, in priority order: a manual mark from the board, then closed linked items. A formal acceptance belongs
 * here too when it exists.
 */
export type BoardDispatchHandled =
  | { kind: 'accepted'; acceptance: BoardAcceptance }
  | { kind: 'manual'; mark: BoardManualMark }
  | { kind: 'item'; closure: BoardItemClosure }

/** The user's formal acceptance (or answer) of a dispatch that waited on them; see `orchestration accept`. */
export type BoardAcceptance = SessionRelationAcceptance

/** How one dispatch reads on the board. */
export type DerivedStatus = {
  status: BoardStatus
  circuitBroken: boolean
  failureReason: string | null
  pendingQuestion: string | null
  endedAt: number | null
  manual: BoardManualMark | null
  /** Set when closed linked items, not a manual mark or an acceptance, made the dispatch read closed. */
  itemClosure: BoardItemClosure | null
  /** Set when the user formally accepted the dispatch; it then reads completed whatever else applies. */
  acceptance: BoardAcceptance | null
  /** Set when the parent session's acceptance completed the dispatch; it has no record of its own. */
  inherited: BoardInheritedAcceptance | null
  /** The dispatch waits on the user because its parent session ended and nobody took over. */
  orphaned: boolean
}

function completedStatus(awaiting: SessionRelationAwaiting | undefined): BoardStatus {
  return awaiting === 'review' ? 'review' : awaiting === 'reply' ? 'waiting' : 'completed'
}

/**
 * What a completed dispatch reads on the board, from the evidence rather than from the worker's own declaration: an
 * unanswered question outranks it, since the user owes an answer; a dispatch whose work a follow-up took over waits
 * for nobody, so it reads handed on; anything else keeps what the report declared.
 */
function completedDispatchStatus(
  awaiting: SessionRelationAwaiting | undefined,
  pendingQuestion: string | null,
  followUpDispatchId: string | undefined
): BoardStatus {
  if (pendingQuestion) {
    return 'waiting'
  }
  if (awaiting && followUpDispatchId) {
    return 'handed_on'
  }
  return completedStatus(awaiting)
}

/**
 * Whether something already handled the dispatch for the person, in priority order: the user's formal acceptance, a
 * manual mark from the board (any settled state), then closed linked items (only a dispatch that finished waiting on review or a reply). Null when the
 * dispatch reads as its real state.
 */
export function boardDispatchHandled(relation: SessionRelationView): BoardDispatchHandled | null {
  if (relation.acceptance) {
    return { kind: 'accepted', acceptance: relation.acceptance }
  }
  const mark = relation.manualState
  if (mark) {
    return { kind: 'manual', mark: { markedAt: mark.markedAt, previous: mark.previous } }
  }
  const awaiting = settledAwaiting(relation)
  const outcome = awaiting ? boardItemsClosedOutcome(relation.items) : null
  if (awaiting && outcome) {
    return {
      kind: 'item',
      closure: { outcome, previous: awaiting === 'review' ? 'review' : 'waiting' }
    }
  }
  return null
}

/**
 * Whether the linked items are all closed, and how: every item done, every item canceled, or a mix. Null with no
 * linked item or while any of them is still open: one open item means the work is not finished.
 */
export function boardItemsClosedOutcome(
  items: readonly Pick<SessionRelationItemRef, 'status'>[] | undefined
): BoardItemClosure['outcome'] | null {
  if (!items || items.length === 0) {
    return null
  }
  if (!items.every((item) => item.status === 'done' || item.status === 'canceled')) {
    return null
  }
  if (items.every((item) => item.status === 'done')) {
    return 'done'
  }
  return items.every((item) => item.status === 'canceled') ? 'canceled' : 'closed'
}

/** What a completed dispatch still waits on, from live state while its row exists and the kept final state after. */
function settledAwaiting(relation: SessionRelationView): SessionRelationAwaiting | null {
  const live = relation.live
  if (live) {
    return live.status === 'completed' ? (live.awaiting ?? null) : null
  }
  const final = relation.finalState
  return final?.status === 'completed' ? (final.awaiting ?? null) : null
}

/**
 * Something that handled the dispatch (see boardDispatchHandled) makes it read completed, or closed for closed linked
 * items, while the failure reason and end time it had stay on the result for the drawer to show. Otherwise live
 * dispatch state wins while the row exists; the kept final state covers it after retirement; neither means archived.
 * A completed dispatch whose report declared it waits on the user reads as `review` or `waiting`, unless an unanswered
 * question, a follow-up that took its work over, or its parent session (`settleWithParent`) says otherwise.
 */
export function deriveBoardStatus(
  relation: SessionRelationView,
  settleWithParent?: (relation: SessionRelationView) => BoardParentSettlement | null
): DerivedStatus {
  const real = deriveRealStatus(relation)
  const handled = boardDispatchHandled(relation)
  if (handled) {
    return {
      ...real,
      status: handled.kind === 'item' ? 'closed' : 'completed',
      pendingQuestion: null,
      manual: handled.kind === 'manual' ? handled.mark : null,
      itemClosure: handled.kind === 'item' ? handled.closure : null,
      acceptance: handled.kind === 'accepted' ? handled.acceptance : null
    }
  }
  const waitsOnUser =
    (real.status === 'review' || real.status === 'waiting') && !real.pendingQuestion
  const settlement = waitsOnUser ? (settleWithParent?.(relation) ?? null) : null
  switch (settlement?.kind) {
    case 'accepted':
      return { ...real, status: 'completed', inherited: settlement.inherited }
    case 'reported':
      return { ...real, status: 'reported' }
    case 'orphaned':
      return { ...real, orphaned: true }
    case undefined:
      return real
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

/**
 * What the dispatch waits on when the board may offer Accept for it: a completed dispatch whose report waits on review
 * or a reply and that nobody accepted yet. Offered even when closed items already show it completed, since only an
 * acceptance records the user's decision.
 */
export function boardAcceptable(relation: SessionRelationView): SessionRelationAwaiting | null {
  if (relation.acceptance) {
    return null
  }
  const eligibility = sessionRelationAcceptEligibility(relation)
  return eligibility.ok ? eligibility.awaiting : null
}

/** A dispatch's acceptance and whether Accept is offered for it, as a board node and each history row carry them. */
export type BoardAcceptFacts = {
  acceptance: BoardAcceptance | null
  /** What the dispatch waits on when Accept is offered for it; null when it is not, and for a root. */
  acceptable: SessionRelationAwaiting | null
}

export function boardAcceptFacts(
  relation: SessionRelationView | undefined,
  derived: Pick<DerivedStatus, 'acceptance'> | null
): BoardAcceptFacts {
  return {
    acceptance: derived?.acceptance ?? null,
    acceptable: relation ? boardAcceptable(relation) : null
  }
}

/**
 * Whether "mark as completed" applies to the dispatch, judged by its real state; a dispatch closed items already show
 * as closed has nothing left to mark, and one waiting on the user (`awaiting`) is closed by Accept instead.
 */
export function boardManualBlock(relation: SessionRelationView): BoardManualBlock {
  const handled = boardDispatchHandled(relation)
  if (handled?.kind === 'item') {
    return 'completed'
  }
  const eligibility = sessionRelationManualEligibility(relation)
  return eligibility.ok ? null : eligibility.reason
}

function deriveRealStatus(relation: SessionRelationView): DerivedStatus {
  const live = relation.live
  // The live row names the follow-up while it exists; the record keeps it for after the row is retired.
  // A follow-up that did not take the delivery over, or was sent before the owner said anything, leaves it waiting.
  const followUpDispatchId =
    relation.stillWaiting || relation.reviewDecision === 'undecided'
      ? undefined
      : (live?.followUpDispatchId ?? relation.followUpDispatchId)
  if (live) {
    const pendingQuestion = live.pendingQuestion ?? null
    switch (live.status) {
      case 'pending':
        return base('pending', pendingQuestion)
      case 'dispatched':
        return base(pendingQuestion ? 'waiting' : 'running', pendingQuestion)
      case 'completed':
        return {
          ...base(
            completedDispatchStatus(live.awaiting, pendingQuestion, followUpDispatchId),
            pendingQuestion
          ),
          endedAt: live.endedAt ?? null
        }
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
      ? {
          ...base(completedDispatchStatus(final.awaiting, null, followUpDispatchId), null),
          endedAt: final.endedAt
        }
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
    manual: null,
    itemClosure: null,
    acceptance: null,
    inherited: null,
    orphaned: false
  }
}
