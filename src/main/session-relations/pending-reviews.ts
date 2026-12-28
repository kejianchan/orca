// The finished dispatches main chats sent that still wait on the owner, read from the relation records (which
// outlive the dispatch rows) with the live row preferred where it exists.
import type {
  PendingReview,
  PendingReviewList
} from '../../shared/session-relations/dispatch-review-types'
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  readDeferredFollowUps,
  readReviewDecisions
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { isMainSessionDispatch, isTakenOver, workerSessionsOf } from './dispatch-review-facts'
import { isRemoteDispatch } from './session-relation-accept'
import {
  awaitingOf,
  parseTime,
  readDispatchOriginRows,
  readDispatchRows,
  reportOf,
  type DbHandle,
  type DispatchOriginRow
} from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

export type { PendingReview, PendingReviewList }

const OTHER_CHATS_LISTED = 5

function itemOf(
  relation: SessionRelation,
  row: DispatchOriginRow | undefined,
  chatSessionId: string
): PendingReview | null {
  const final = relation.finalState
  const awaiting = row
    ? awaitingOf(row)
    : final?.status === 'completed'
      ? final.awaiting
      : undefined
  const endedAt = row ? parseTime(row.completed_at) : final?.endedAt
  if (!awaiting || endedAt === undefined) {
    return null
  }
  return {
    dispatchId: relation.dispatchId,
    title: (row ? row.task_title : final?.title) || relation.dispatchId,
    awaiting,
    chatSessionId,
    reportPath: (row ? reportOf(row).reportPath : final?.reportPath) ?? null,
    endedAt
  }
}

/** `own` oldest first; `others` (a bot's Home only) newest first, at most five. */
export async function listPendingReviews(
  db: DbHandle,
  store: SessionRelationStore,
  query: { chatSessionId: string; home: boolean; since: number }
): Promise<PendingReviewList> {
  const relations = await store.list()
  const rootOf = createChatOrcaSessionIdResolver()
  const chat = rootOf(query.chatSessionId)
  const workers = workerSessionsOf(relations)
  const candidates = relations.filter(
    (relation) =>
      relation.parentOrcaSessionId &&
      !relation.acceptance &&
      !workers.has(relation.parent.sessionId) &&
      (query.home || rootOf(relation.parentOrcaSessionId) === chat)
  )
  const ids = candidates.map((relation) => relation.dispatchId)
  const rows = readDispatchOriginRows(db, ids)
  const accepted = readDispatchAcceptances(db, ids)
  const decisions = readReviewDecisions(db, ids)
  const unconfirmed = readDeferredFollowUps(db)
  const followUpIds = candidates.flatMap(
    (relation) =>
      rows.get(relation.dispatchId)?.follow_up_dispatch_id ?? relation.followUpDispatchId ?? []
  )
  const followUps = readDispatchRows(db, followUpIds)
  const byId = new Map(relations.map((relation) => [relation.dispatchId, relation]))

  const found: PendingReview[] = []
  for (const relation of candidates) {
    const id = relation.dispatchId
    const row = rows.get(id)
    const followUpDispatchId = row?.follow_up_dispatch_id ?? relation.followUpDispatchId
    const followUpStatus = followUpDispatchId
      ? (followUps.get(followUpDispatchId)?.status ??
        byId.get(followUpDispatchId)?.finalState?.status)
      : undefined
    const decision = decisions.get(id) ?? relation.reviewDecision
    if (
      accepted.has(id) ||
      isTakenOver({
        decision,
        followUpDispatchId,
        followUpStatus,
        unconfirmed: Boolean(followUpDispatchId && unconfirmed.has(followUpDispatchId))
      }) ||
      (row && (!isMainSessionDispatch(db, row) || isRemoteDispatch(db, id, row.run_id)))
    ) {
      continue
    }
    const item = itemOf(relation, row, rootOf(relation.parentOrcaSessionId!))
    if (item && item.endedAt >= query.since) {
      found.push(item)
    }
  }
  found.sort((a, b) => a.endedAt - b.endedAt)
  const own = found.filter((item) => item.chatSessionId === chat)
  const others = query.home ? found.filter((item) => item.chatSessionId !== chat).toReversed() : []
  return {
    own,
    others: others.slice(0, OTHER_CHATS_LISTED),
    moreOthers: Math.max(0, others.length - OTHER_CHATS_LISTED)
  }
}
