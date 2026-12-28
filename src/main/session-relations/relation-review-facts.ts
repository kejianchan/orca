// The review facts a relation record carries for the board: what the follow-up said about a delivery, and the open
// decisions of the helpers under it. Both are kept in the record ahead of the dispatch rows' retirement.
import type {
  SessionRelation,
  SessionRelationHelperDecision
} from '../../shared/session-relations/session-relation-types'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import { readReviewDecisions } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import {
  followUpsFailed,
  hasNewerDelivery,
  isContinued,
  isOpenDelivery,
  readDeliveryFacts,
  recordedSuccessor,
  type DeliveryFacts
} from './delivery-chain'
import { listUnsettledHelperDecisions } from './helper-decisions'
import { readDispatchRows, type DbHandle } from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

/** The open helper decisions of each dispatch with a live row that no started follow-up continues. */
function liveHelperDecisions(
  db: DbHandle,
  relations: readonly SessionRelation[]
): Map<string, SessionRelationHelperDecision[]> {
  const found = new Map<string, SessionRelationHelperDecision[]>()
  const creators = db.db
    .prepare(
      'SELECT DISTINCT creator_dispatch_id AS id FROM dispatch_contexts WHERE creator_dispatch_id IS NOT NULL'
    )
    .all()
  const rows = readDispatchRows(
    db,
    relations.map((relation) => relation.dispatchId)
  )
  if (creators.length === 0) {
    // Still answered for live rows, so a kept list empties once its helpers are gone.
    for (const id of rows.keys()) {
      found.set(id, [])
    }
    return found
  }
  const facts = readDeliveryFacts(db, [...rows.keys()], relations)
  for (const id of rows.keys()) {
    found.set(
      id,
      isContinued(facts, id)
        ? []
        : listUnsettledHelperDecisions(db, id, relations).map((item) => ({
            dispatchId: item.dispatchId,
            title: item.title,
            body: item.body,
            at: item.endedAt
          }))
    )
  }
  return found
}

export async function mirrorDispatchReviewFacts(
  db: DbHandle,
  store: SessionRelationStore
): Promise<void> {
  const relations = await store.list()
  const decisions = readReviewDecisions(
    db,
    relations.map((relation) => relation.dispatchId)
  )
  await store.setReviewDecisions(
    [...decisions].map(([dispatchId, reviewDecision]) => ({ dispatchId, reviewDecision }))
  )
  const facts = readDeliveryFacts(
    db,
    relations.map((relation) => relation.dispatchId),
    relations
  )
  const recorded = new Set(relations.map((relation) => relation.dispatchId))
  await store.bridgeFollowUps(
    relations.flatMap(({ dispatchId }) => {
      const followUpDispatchId = recordedSuccessor(facts, dispatchId, (id) => recorded.has(id))
      return followUpDispatchId ? [{ dispatchId, followUpDispatchId }] : []
    })
  )
  await store.setFollowUpFailed(
    relations.flatMap(({ dispatchId }) => {
      const failed = followUpsFailed(facts, dispatchId)
      return failed === undefined ? [] : [{ dispatchId, failed }]
    })
  )
  await store.setHelperDecisions(
    [...liveHelperDecisions(db, relations)].map(([dispatchId, helperDecisions]) => ({
      dispatchId,
      helperDecisions
    }))
  )
}

/** The relations as a reader gets them: live facts where rows exist, else the kept ones still unanswered. */
export function withReviewFacts(
  db: DbHandle | null,
  relations: readonly SessionRelation[]
): SessionRelation[] {
  const ids = relations.map((relation) => relation.dispatchId)
  let decisions = new Map<string, 'changes' | 'undecided'>()
  let live = new Map<string, SessionRelationHelperDecision[]>()
  let accepted = new Set<string>()
  let chains: DeliveryFacts | null = null
  if (db) {
    try {
      decisions = readReviewDecisions(db, ids)
      live = liveHelperDecisions(db, relations)
      const kept = relations.flatMap(
        (relation) => relation.helperDecisions?.map((item) => item.dispatchId) ?? []
      )
      accepted = new Set(readDispatchAcceptances(db, kept).keys())
      chains = readDeliveryFacts(db, ids, relations)
    } catch (error) {
      console.warn('[session-relations] could not read delivery reviews:', error)
    }
  }
  const byId = new Map(relations.map((relation) => [relation.dispatchId, relation]))
  const stillOpen = (item: SessionRelationHelperDecision): boolean => {
    const helper = byId.get(item.dispatchId)
    // Without a record its answer could never be recorded once its row is gone.
    return Boolean(
      helper &&
      !helper.acceptance &&
      (!helper.followUpDispatchId || helper.followUpFailed) &&
      !accepted.has(item.dispatchId)
    )
  }
  // Built once: without a database the records alone answer.
  const facts = chains ?? readDeliveryFacts(null, ids, relations)
  return relations.map((relation) => {
    const { helperDecisions: kept, ...rest } = relation
    const helperDecisions = live.get(relation.dispatchId) ?? kept?.filter(stillOpen) ?? []
    const { reviewDecision: keptDecision, ...record } = rest
    const decided = decisions.get(relation.dispatchId) ?? keptDecision
    // A newer delivery speaks for an undecided one: the board then reads this one as handed on.
    const reviewDecision =
      decided === 'undecided' && hasNewerDelivery(facts, relation.dispatchId) ? undefined : decided
    const stillWaiting =
      facts.node(relation.dispatchId)?.followUp !== undefined &&
      isOpenDelivery(facts, relation.dispatchId)
    return {
      ...record,
      ...(stillWaiting ? { stillWaiting } : {}),
      ...(reviewDecision ? { reviewDecision } : {}),
      ...(helperDecisions.length > 0 ? { helperDecisions } : {})
    }
  })
}
