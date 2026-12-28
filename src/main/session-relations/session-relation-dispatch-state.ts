import type {
  SessionRelation,
  SessionRelationAcceptance,
  SessionRelationLiveState,
  SessionRelationsResult,
  SessionRelationView
} from '../../shared/session-relations/session-relation-types'
import { getSessionRelationStore, type SessionRelationStore } from './session-relation-store'
import {
  backfillParentChats,
  type SessionRelationChatWorkspace
} from './session-relation-parent-chat-backfill'
import { backfillChildWorkspaces } from './session-relation-child-workspace-backfill'
import { mirrorDispatchReviewFacts, withReviewFacts } from './relation-review-facts'
import { withAutoFollowUpTitle } from './delivery-title'
import { workerReportPath } from './worker-report-path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  awaitingOf,
  isSettled,
  parseTime,
  readDispatchOriginRows,
  readDispatchRows,
  readPendingQuestions,
  reportOf,
  type DbHandle,
  type PendingQuestion
} from './session-relation-dispatch-rows'

type SiblingDispatchRow = { id: string; created_at: string | null }

/**
 * Records the dispatches a coordinator sent to an already-recorded worker chat that the store lacks: follow-ups the
 * recorder missed, and every follow-up before records were kept per dispatch. Only chat workers qualify, since an
 * Orca chat session keeps its conversation while a terminal pane can start another one.
 */
export async function backfillSiblingDispatches(
  db: DbHandle,
  store: SessionRelationStore
): Promise<number> {
  const relations = await store.list()
  if (relations.length === 0) {
    return 0
  }
  const known = new Set(relations.map((relation) => relation.dispatchId))
  const rows = readDispatchRows(db, [...known])
  const seenGroups = new Set<string>()
  const added: SessionRelation[] = []
  for (const relation of relations) {
    const row = rows.get(relation.dispatchId)
    if (!row?.assignee_orca_session_id) {
      continue
    }
    const creatorColumn = row.creator_orca_session_id
      ? 'creator_orca_session_id'
      : row.creator_pane_key
        ? 'creator_pane_key'
        : null
    const creator = row.creator_orca_session_id ?? row.creator_pane_key
    if (!creatorColumn || !creator) {
      continue
    }
    const group = `${row.assignee_orca_session_id}\u0000${creatorColumn}\u0000${creator}\u0000${relation.parent.sessionId}\u0000${relation.child.sessionId}`
    if (seenGroups.has(group)) {
      continue
    }
    seenGroups.add(group)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns SiblingDispatchRow names.
    const siblings = db.db
      .prepare(
        `SELECT id, created_at FROM dispatch_contexts
         WHERE assignee_orca_session_id = ? AND ${creatorColumn} = ?
         ORDER BY rowid ASC`
      )
      .all(row.assignee_orca_session_id, creator) as SiblingDispatchRow[]
    for (const sibling of siblings) {
      if (known.has(sibling.id)) {
        continue
      }
      known.add(sibling.id)
      added.push({
        parent: relation.parent,
        child: relation.child,
        dispatchId: sibling.id,
        recordedAt: parseTime(sibling.created_at) ?? Date.now()
      })
    }
  }
  return added.length > 0 ? store.recordMany(added) : 0
}

/** Copies acceptances the database holds into relation records that lack them, ahead of the rows' retirement. */
async function mirrorDispatchAcceptances(db: DbHandle, store: SessionRelationStore): Promise<void> {
  const missing = (await store.list()).filter((relation) => !relation.acceptance)
  const accepted = readDispatchAcceptances(
    db,
    missing.map((relation) => relation.dispatchId)
  )
  for (const [dispatchId, acceptance] of accepted) {
    await store.setAcceptance(dispatchId, acceptance)
  }
}

/**
 * Copies which follow-up dispatch took a recorded dispatch's work over into the relation records that lack it, ahead
 * of the rows' retirement: the hand-over is a fact that outlives the row.
 */
async function mirrorDispatchFollowUps(db: DbHandle, store: SessionRelationStore): Promise<void> {
  const missing = (await store.list()).filter((relation) => !relation.followUpDispatchId)
  const rows = readDispatchRows(
    db,
    missing.map((relation) => relation.dispatchId)
  )
  const entries: { dispatchId: string; followUpDispatchId: string }[] = []
  for (const relation of missing) {
    const followUpDispatchId = rows.get(relation.dispatchId)?.follow_up_dispatch_id
    if (followUpDispatchId) {
      entries.push({ dispatchId: relation.dispatchId, followUpDispatchId })
    }
  }
  await store.setFollowUps(entries)
}

/** The titles to keep with final states; the outcome is kept even when they cannot be read. */
function readTitles(db: DbHandle, ids: readonly string[]): Map<string, string> {
  try {
    return new Map(
      [...readDispatchOriginRows(db, ids).values()].flatMap((row) =>
        row.task_title ? [[row.id, row.task_title] as const] : []
      )
    )
  } catch (error) {
    console.warn('[session-relations] could not read dispatch titles:', error)
    return new Map()
  }
}

/** Copies the outcome of finished dispatches into the permanent relation records, ahead of the dispatch rows' retirement. */
export async function archiveSettledDispatchOutcomes(
  db: DbHandle,
  store: SessionRelationStore
): Promise<number> {
  try {
    await backfillSiblingDispatches(db, store)
  } catch (error) {
    console.warn('[session-relations] could not backfill follow-up dispatches:', error)
  }
  try {
    await mirrorDispatchAcceptances(db, store)
  } catch (error) {
    console.warn('[session-relations] could not keep dispatch acceptances:', error)
  }
  try {
    await mirrorDispatchFollowUps(db, store)
  } catch (error) {
    console.warn('[session-relations] could not keep dispatch follow-ups:', error)
  }
  try {
    await mirrorDispatchReviewFacts(db, store)
  } catch (error) {
    console.warn('[session-relations] could not keep dispatch reviews:', error)
  }
  const pending = (await store.list()).filter((relation) => !relation.finalState)
  if (pending.length === 0) {
    return 0
  }
  const rows = readDispatchRows(
    db,
    pending.map((relation) => relation.dispatchId)
  )
  const titles = readTitles(db, [...rows.keys()])
  const entries: Parameters<SessionRelationStore['setFinalStates']>[0][number][] = []
  for (const relation of pending) {
    const row = rows.get(relation.dispatchId)
    if (!row || !isSettled(row.status)) {
      continue
    }
    const awaiting = awaitingOf(row)
    const reportPath = workerReportPath(db, relation, reportOf(row).reportPath)
    entries.push({
      dispatchId: relation.dispatchId,
      finalState: {
        status: row.status,
        endedAt: parseTime(row.completed_at) ?? Date.now(),
        ...(row.last_failure ? { failureReason: row.last_failure } : {}),
        ...(awaiting ? { awaiting } : {}),
        ...(titles.get(row.id) ? { title: titles.get(row.id)! } : {}),
        ...(reportPath ? { reportPath } : {})
      }
    })
  }
  return entries.length > 0 ? store.setFinalStates(entries) : 0
}

/** Relations with each dispatch's current state attached; a null database (none yet, or closed) attaches nothing. */
export async function listSessionRelationsWithLiveState(
  db: DbHandle | null,
  store: SessionRelationStore,
  chatWorkspace?: SessionRelationChatWorkspace
): Promise<SessionRelationsResult> {
  if (db) {
    try {
      await backfillSiblingDispatches(db, store)
    } catch (error) {
      console.warn('[session-relations] could not backfill follow-up dispatches:', error)
    }
  }
  try {
    await backfillParentChats(db, store, chatWorkspace)
  } catch (error) {
    console.warn('[session-relations] could not backfill coordinator chats:', error)
  }
  try {
    await backfillChildWorkspaces(db, store, chatWorkspace)
  } catch (error) {
    console.warn('[session-relations] could not backfill worker workspaces:', error)
  }
  const relations: SessionRelation[] = await store.list()
  const fromRecords = (): SessionRelationsResult => ({
    relations: withReviewFacts(null, relations).map((relation) =>
      withAutoFollowUpTitle(null, relations, relation)
    )
  })
  if (!db || relations.length === 0) {
    return fromRecords()
  }
  try {
    const ids = relations.map((relation) => relation.dispatchId)
    const rows = readDispatchRows(db, ids)
    let acceptances = new Map<string, SessionRelationAcceptance>()
    try {
      acceptances = readDispatchAcceptances(db, ids)
    } catch (error) {
      console.warn('[session-relations] could not read dispatch acceptances:', error)
    }
    // Every dispatch, not only the open ones: a worker that asked a question after its dispatch settled still waits.
    let questions = new Map<string, PendingQuestion>()
    try {
      questions = readPendingQuestions(db, ids)
    } catch (error) {
      console.warn('[session-relations] could not read pending questions:', error)
    }
    return {
      relations: withReviewFacts(db, relations).map((relation): SessionRelationView => {
        // The database holds the acceptance while the row lives; the record's own copy covers it after.
        const accepted = acceptances.get(relation.dispatchId) ?? relation.acceptance
        const row = rows.get(relation.dispatchId)
        const withAcceptance = withAutoFollowUpTitle(
          db,
          relations,
          accepted ? { ...relation, acceptance: accepted } : relation,
          row
        )
        if (!row) {
          return withAcceptance
        }
        const endedAt = isSettled(row.status) ? parseTime(row.completed_at) : undefined
        const pendingQuestion = questions.get(relation.dispatchId)
        const awaiting = awaitingOf(row)
        const coordinator =
          row.creator_orca_session_id || row.creator_pane_key
            ? {
                orcaSessionId: row.creator_orca_session_id,
                paneKey: row.creator_pane_key
              }
            : null
        const live: SessionRelationLiveState = {
          status: row.status,
          ...(row.last_failure && isSettled(row.status) ? { failureReason: row.last_failure } : {}),
          ...(endedAt === undefined ? {} : { endedAt }),
          ...(pendingQuestion
            ? { pendingQuestion: pendingQuestion.body, pendingQuestionId: pendingQuestion.id }
            : {}),
          ...(awaiting ? { awaiting } : {}),
          ...(coordinator ? { coordinator } : {}),
          ...(row.follow_up_dispatch_id ? { followUpDispatchId: row.follow_up_dispatch_id } : {})
        }
        return { ...withAcceptance, live }
      })
    }
  } catch (error) {
    console.warn('[session-relations] could not read dispatch state:', error)
    return fromRecords()
  }
}

/** The maintenance hook: keeps finished dispatches in the profile's relation records. */
export function archiveSettledDispatchOutcomesForProfile(db: DbHandle): Promise<number> {
  return archiveSettledDispatchOutcomes(
    db,
    getSessionRelationStore(getAppEnvironment().getPath('userData'))
  )
}
