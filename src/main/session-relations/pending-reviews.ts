// The finished dispatches main chats sent that still wait on the owner, read from the relation records (which
// outlive the dispatch rows) with the live row preferred where it exists.
import type {
  PendingReview,
  PendingReviewList
} from '../../shared/session-relations/dispatch-review-types'
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { chainBackFrom, isOpenDelivery, readDeliveryFacts } from './delivery-chain'
import { isMainSessionDispatch, workerSessionsOf } from './dispatch-review-facts'
import { isRemoteDispatch } from './session-relation-accept'
import {
  awaitingOf,
  parseTime,
  readDispatchOriginRows,
  reportOf,
  type DbHandle,
  type DispatchOriginRow
} from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'
import { workerReportPath } from './worker-report-path'

export type { PendingReview, PendingReviewList }

const OTHER_CHATS_LISTED = 5
// The Task title upstream writes on every automatic follow-up.
const AUTO_FOLLOW_UP_TITLE = 'New messages'

/** The report's subject, else the round's Task title, looking further back past automatic follow-ups. */
export function deliveryTitleOf(
  db: DbHandle,
  relations: readonly SessionRelation[],
  dispatchId: string,
  row: DispatchOriginRow | undefined
): string {
  const recordedTitle = (id: string): string | undefined =>
    relations.find((other) => other.dispatchId === id)?.finalState?.title
  const subject = row ? reportOf(row).subject?.trim() : undefined
  if (subject) {
    return subject
  }
  const own = (row ? row.task_title : recordedTitle(dispatchId)) || dispatchId
  if (own !== AUTO_FOLLOW_UP_TITLE) {
    return own
  }
  const seen = new Set<string>()
  for (let id: string | undefined = dispatchId; id && !seen.has(id);) {
    seen.add(id)
    // Cleaned rows leave only the records, where the earlier round names this one as its follow-up.
    id =
      chainBackFrom(db, id)[1] ??
      relations.find((other) => other.followUpDispatchId === id)?.dispatchId
    if (!id) {
      break
    }
    const earlier = readDispatchOriginRows(db, [id]).get(id)
    const title = earlier ? earlier.task_title : recordedTitle(id)
    if (title && title !== AUTO_FOLLOW_UP_TITLE) {
      return title
    }
  }
  return own
}

function itemOf(
  db: DbHandle,
  relations: readonly SessionRelation[],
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
    title: deliveryTitleOf(db, relations, relation.dispatchId, row),
    awaiting,
    chatSessionId,
    reportPath: workerReportPath(db, relation, row ? reportOf(row).reportPath : final?.reportPath),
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
  const facts = readDeliveryFacts(db, ids, relations)

  const found: PendingReview[] = []
  for (const relation of candidates) {
    const id = relation.dispatchId
    const row = rows.get(id)
    if (
      !isOpenDelivery(facts, id) ||
      (row && (!isMainSessionDispatch(db, row) || isRemoteDispatch(db, id, row.run_id)))
    ) {
      continue
    }
    const item = itemOf(db, relations, relation, row, rootOf(relation.parentOrcaSessionId!))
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
