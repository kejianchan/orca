// A sub-session's finished dispatch settles with its parent session: the parent answers for it to the user. Derived
// from the records on every read, so undoing the parent's acceptance restores what the sub-session showed.
import type {
  SessionRelationAwaiting,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import { boardDispatchHandled, type BoardAcceptance } from './orchestration-board-derive'

/** What completed a sub-session's dispatch: its parent session's dispatch and the formal acceptance behind it. */
export type BoardInheritedAcceptance = {
  parentDispatchId: string
  parentSessionId: string
  acceptance: BoardAcceptance
}

/**
 * How a dispatch that waits on the user stands with its parent session: `accepted` = the parent's delivery was
 * formally accepted; `reported` = the parent has it; `orphaned` = the parent ended and nobody took over.
 */
export type BoardParentSettlement =
  | { kind: 'accepted'; inherited: BoardInheritedAcceptance }
  | { kind: 'reported' }
  | { kind: 'orphaned' }

type Outcome = {
  open: boolean
  completed: boolean
  endedAt: number | null
  awaiting: SessionRelationAwaiting | null
}

/** What a parent session's dispatches, follow-ups included, hold. */
type ParentWork = {
  open: boolean
  latestSuccessEnd: number | null
  /** Successful dispatches that declared review, earliest end first. */
  reviews: { relation: SessionRelationView; endedAt: number }[]
}

/** The live row wins while it exists; the kept final state covers it after retirement. */
function outcomeOf(relation: SessionRelationView): Outcome {
  const state = relation.live ?? relation.finalState
  const completed = state?.status === 'completed'
  return {
    open: relation.live?.status === 'pending' || relation.live?.status === 'dispatched',
    completed,
    endedAt: state?.endedAt ?? null,
    awaiting: completed ? (state.awaiting ?? null) : null
  }
}

function followUpOf(relation: SessionRelationView): string | undefined {
  return relation.live?.followUpDispatchId ?? relation.followUpDispatchId
}

/** Whether a delivery may itself settle through its own parent: nothing earlier already decides what it reads. */
function settlesThroughParent(relation: SessionRelationView): boolean {
  return !boardDispatchHandled(relation) && !relation.live?.pendingQuestion && !followUpOf(relation)
}

/**
 * Indexes every record once; the returned function answers for one dispatch, or null when its parent is a main
 * session (nothing dispatched it), which the rule does not cover.
 */
export function createBoardParentSettlement(
  relations: readonly SessionRelationView[]
): (relation: SessionRelationView) => BoardParentSettlement | null {
  const byChild = new Map<string, SessionRelationView[]>()
  const byDispatchId = new Map<string, SessionRelationView>()
  for (const relation of relations) {
    byDispatchId.set(relation.dispatchId, relation)
    const list = byChild.get(relation.child.sessionId)
    if (list) {
      list.push(relation)
    } else {
      byChild.set(relation.child.sessionId, [relation])
    }
  }

  const workBySession = new Map<string, ParentWork>()
  const parentWork = (sessionId: string): ParentWork => {
    const known = workBySession.get(sessionId)
    if (known) {
      return known
    }
    const work: ParentWork = { open: false, latestSuccessEnd: null, reviews: [] }
    // A set visits members added while it is iterated, once each, so follow-up loops end.
    const members = new Set(byChild.get(sessionId))
    for (const relation of members) {
      const followUpId = followUpOf(relation)
      const followUp = followUpId ? byDispatchId.get(followUpId) : undefined
      if (followUp) {
        members.add(followUp)
      }
      const { open, completed, endedAt, awaiting } = outcomeOf(relation)
      work.open ||= open
      if (!completed || endedAt === null) {
        continue
      }
      work.latestSuccessEnd = Math.max(work.latestSuccessEnd ?? endedAt, endedAt)
      if (awaiting === 'review') {
        work.reviews.push({ relation, endedAt })
      }
    }
    work.reviews.sort((a, b) => a.endedAt - b.endedAt)
    workBySession.set(sessionId, work)
    return work
  }

  const ancestorsBySession = new Map<string, ReadonlySet<string>>()
  /** The session and every session above it. */
  const ancestorsOf = (sessionId: string): ReadonlySet<string> => {
    const known = ancestorsBySession.get(sessionId)
    if (known) {
      return known
    }
    const seen = new Set([sessionId])
    for (const id of seen) {
      for (const relation of byChild.get(id) ?? []) {
        seen.add(relation.parent.sessionId)
      }
    }
    ancestorsBySession.set(sessionId, seen)
    return seen
  }

  const results = new Map<SessionRelationView, BoardParentSettlement>()
  const settle = (start: SessionRelationView): void => {
    // Each step moves to the parent delivery the previous one waits for; iterative, so long chains are safe.
    const path: { relation: SessionRelationView; next: SessionRelationView }[] = []
    const onPath = new Map<SessionRelationView, number>()
    let current = start
    let result: BoardParentSettlement
    for (;;) {
      const known = results.get(current)
      if (known) {
        result = known
        break
      }
      const parentSessionId = current.parent.sessionId
      // A dispatch that loops back onto its own session has nobody above to answer for it.
      if (ancestorsOf(parentSessionId).has(current.child.sessionId)) {
        result = { kind: 'orphaned' }
        break
      }
      const work = parentWork(parentSessionId)
      const { endedAt } = outcomeOf(current)
      const delivery =
        endedAt === null ? undefined : work.reviews.find((entry) => entry.endedAt >= endedAt)
      if (!delivery) {
        const takenOver =
          work.open ||
          (endedAt !== null && work.latestSuccessEnd !== null && work.latestSuccessEnd >= endedAt)
        result = { kind: takenOver ? 'reported' : 'orphaned' }
        break
      }
      const next = delivery.relation
      const formal = next.acceptance
      onPath.set(current, path.length)
      path.push({ relation: current, next })
      if (formal) {
        result = acceptedThrough(current, next, formal)
        path.pop()
        break
      }
      const loopStart = onPath.get(next)
      if (loopStart !== undefined) {
        // Follow-ups can close a loop the parent links alone do not show: nobody in it has taken over.
        for (const { relation } of path.splice(loopStart)) {
          results.set(relation, { kind: 'orphaned' })
        }
        result = { kind: 'orphaned' }
        current = next
        break
      }
      if (!settlesThroughParent(next) || !byChild.has(next.parent.sessionId)) {
        result = { kind: 'reported' }
        path.pop()
        break
      }
      current = next
    }
    results.set(current, result)
    for (const { relation, next } of path.toReversed()) {
      const above = results.get(next)
      results.set(
        relation,
        above?.kind === 'accepted'
          ? acceptedThrough(relation, next, above.inherited.acceptance)
          : { kind: 'reported' }
      )
    }
  }

  return (relation) => {
    if (!byChild.has(relation.parent.sessionId)) {
      return null
    }
    settle(relation)
    return results.get(relation) ?? null
  }
}

function acceptedThrough(
  relation: SessionRelationView,
  delivery: SessionRelationView,
  acceptance: BoardAcceptance
): BoardParentSettlement {
  return {
    kind: 'accepted',
    inherited: {
      parentDispatchId: delivery.dispatchId,
      parentSessionId: relation.parent.sessionId,
      acceptance
    }
  }
}
