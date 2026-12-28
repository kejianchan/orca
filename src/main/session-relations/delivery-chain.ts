// The one judgement of a delivery along its chain of follow-ups, shared by the follow-up check, the waiting
// list, the helpers' open decisions and the board.
import type { DispatchOpenReviewDecision } from '../../shared/session-relations/dispatch-review-types'
import type {
  SessionRelation,
  SessionRelationAwaiting
} from '../../shared/session-relations/session-relation-types'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  readDeferredFollowUps,
  readReviewDecisions
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import {
  awaitingOf,
  chunks,
  readDispatchRows,
  type DbHandle
} from './session-relation-dispatch-rows'

type ChainNode = {
  status: string | undefined
  awaiting: SessionRelationAwaiting | undefined
  followUp: string | undefined
}

export type DeliveryFacts = {
  node: (dispatchId: string) => ChainNode | undefined
  accepted: (dispatchId: string) => boolean
  decision: (dispatchId: string) => DispatchOpenReviewDecision | undefined
  /** The record says every follow-up failed, for when theirs can no longer be read. */
  followUpFailed: (dispatchId: string) => boolean
  /** A follow-up whose start nobody has seen yet. */
  unconfirmed: (dispatchId: string) => boolean
}

/** The dispatch and the ones it follows up, newest first. */
export function chainBackFrom(db: DbHandle, dispatchId: string): string[] {
  const read = db.db.prepare(
    'SELECT follow_up_of_dispatch_id AS earlier FROM dispatch_contexts WHERE id = ?'
  )
  const chain = new Set<string>()
  for (let id: unknown = dispatchId; typeof id === 'string' && !chain.has(id);) {
    chain.add(id)
    id = read.get(id)?.earlier
  }
  return [...chain]
}

function startingWorkers(db: DbHandle, ids: readonly string[]): Set<string> {
  const table = db.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'worker_dispatches'")
    .get()
  const found = new Set<string>()
  for (const chunk of table ? chunks(ids) : []) {
    const rows = db.db
      .prepare(
        `SELECT dispatch_id AS id FROM worker_dispatches WHERE state IN ('starting', 'start_unknown')
         AND dispatch_id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk)
    for (const row of rows) {
      found.add(String(row.id))
    }
  }
  return found
}

/** These dispatches and everything that followed them, from live rows first, then the kept records. */
export function readDeliveryFacts(
  db: DbHandle | null,
  dispatchIds: readonly string[],
  relations: readonly SessionRelation[] = []
): DeliveryFacts {
  const records = new Map(relations.map((relation) => [relation.dispatchId, relation]))
  const nodes = new Map<string, ChainNode>()
  const seen = new Set<string>()
  let next = [...new Set(dispatchIds)]
  while (next.length > 0) {
    const rows = db ? readDispatchRows(db, next) : new Map()
    const later: string[] = []
    for (const id of next) {
      seen.add(id)
      const row = rows.get(id)
      const record = records.get(id)
      const final = record?.finalState
      const followUp = row?.follow_up_dispatch_id ?? record?.followUpDispatchId
      if (row || record) {
        nodes.set(id, {
          status: row ? row.status : final?.status,
          awaiting: row
            ? awaitingOf(row)
            : final?.status === 'completed'
              ? final.awaiting
              : undefined,
          followUp
        })
      }
      if (followUp && !seen.has(followUp)) {
        later.push(followUp)
      }
    }
    next = later
  }
  const ids = [...seen]
  const accepted = db ? readDispatchAcceptances(db, ids) : new Map()
  const decisions = db ? readReviewDecisions(db, ids) : new Map()
  const deferred = db ? readDeferredFollowUps(db) : new Set<string>()
  const starting = db ? startingWorkers(db, ids) : new Set<string>()
  return {
    node: (id) => nodes.get(id),
    accepted: (id) => accepted.has(id) || Boolean(records.get(id)?.acceptance),
    decision: (id) => decisions.get(id) ?? records.get(id)?.reviewDecision,
    followUpFailed: (id) => Boolean(records.get(id)?.followUpFailed),
    unconfirmed: (id) => deferred.has(id) || starting.has(id)
  }
}

/** Every dispatch that followed this one, with what is known of it. */
function followersOf(
  facts: DeliveryFacts,
  dispatchId: string
): { id: string; node: ChainNode | undefined }[] {
  const seen = new Set([dispatchId])
  const followers: { id: string; node: ChainNode | undefined }[] = []
  for (let id = facts.node(dispatchId)?.followUp; id && !seen.has(id);) {
    seen.add(id)
    const node = facts.node(id)
    followers.push({ id, node })
    id = node?.followUp
  }
  return followers
}

/**
 * A later dispatch of the chain delivered and speaks for this one: it waits on review, or on the same thing. A
 * later question does not replace a result that still waits on review.
 */
export function hasNewerDelivery(facts: DeliveryFacts, dispatchId: string): boolean {
  const awaiting = facts.node(dispatchId)?.awaiting
  return followersOf(facts, dispatchId).some(
    ({ node }) =>
      node?.status === 'completed' && (node.awaiting === 'review' || node.awaiting === awaiting)
  )
}

const hasFailed = (status: string | undefined): boolean =>
  status === 'failed' || status === 'circuit_broken'

/** A follow-up that started: not failed or stopped, and seen to start unless it has already finished. */
function hasStarted(facts: DeliveryFacts, id: string, status: string | undefined): boolean {
  if (hasFailed(status)) {
    return false
  }
  return status === 'completed' || !facts.unconfirmed(id)
}

/** Whether some later follow-up started, so the work moved on from this dispatch. */
export function isContinued(facts: DeliveryFacts, dispatchId: string): boolean {
  const failed = facts.followUpFailed(dispatchId)
  // One nothing is known of counts as started, unless the record says they all failed.
  return followersOf(facts, dispatchId).some(
    ({ id, node }) => (node !== undefined || !failed) && hasStarted(facts, id, node?.status)
  )
}

/**
 * The recorded dispatch to link this one to, past follow-ups that have no record: once the rows are gone, the
 * records alone must still walk the chain. Undefined keeps the link: the next one is recorded, or nothing later
 * is, or skipping would lose a follow-up that started.
 */
export function recordedSuccessor(
  facts: DeliveryFacts,
  dispatchId: string,
  isRecorded: (dispatchId: string) => boolean
): string | undefined {
  const followers = followersOf(facts, dispatchId)
  const at = followers.findIndex(({ id }) => isRecorded(id))
  if (at <= 0) {
    return undefined
  }
  const target = followers[at]!
  const nothingLost =
    followers.slice(0, at).every(({ node }) => hasFailed(node?.status)) ||
    hasStarted(facts, target.id, target.node?.status)
  return nothingLost ? target.id : undefined
}

/** What the follow-ups that can still be read say: undefined leaves a record's mark as it is. */
export function followUpsFailed(facts: DeliveryFacts, dispatchId: string): boolean | undefined {
  const followers = followersOf(facts, dispatchId)
  if (followers.some(({ id, node }) => node && hasStarted(facts, id, node.status))) {
    return false
  }
  return followers.length > 0 && followers.every(({ node }) => hasFailed(node?.status))
    ? true
    : undefined
}

/**
 * Whether this delivery still waits on the owner: it succeeded and asked, nothing is recorded, no newer delivery
 * replaced it, and no later follow-up took it over. One marked "not decided yet" is never taken over; one marked
 * "needs changes" always is.
 */
export function isOpenDelivery(facts: DeliveryFacts, dispatchId: string): boolean {
  const node = facts.node(dispatchId)
  if (node?.status !== 'completed' || !node.awaiting || facts.accepted(dispatchId)) {
    return false
  }
  const decision = facts.decision(dispatchId)
  if (decision === 'changes' || hasNewerDelivery(facts, dispatchId)) {
    return false
  }
  return decision === 'undecided' || !isContinued(facts, dispatchId)
}
