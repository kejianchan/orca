import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import {
  isSessionRelationAwaiting,
  type SessionRelation,
  type SessionRelationAcceptance,
  type SessionRelationAwaiting,
  type SessionRelationLiveState,
  type SessionRelationLiveStatus,
  type SessionRelationSettledStatus,
  type SessionRelationsResult
} from '../../shared/session-relations/session-relation-types'
import { getSessionRelationStore, type SessionRelationStore } from './session-relation-store'
import {
  backfillParentChats,
  type SessionRelationChatWorkspace
} from './session-relation-parent-chat-backfill'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { readDispatchAcceptances } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'

type DbHandle = Pick<OrchestrationDb, 'db'>

export type DispatchStateRow = {
  id: string
  run_id: string | null
  status: SessionRelationLiveStatus
  last_failure: string | null
  completed_at: string | null
  task_result: string | null
  assignee_orca_session_id: string | null
  creator_orca_session_id: string | null
  creator_pane_key: string | null
}

type SiblingDispatchRow = { id: string; created_at: string | null }

// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += IDS_PER_QUERY) {
    out.push(items.slice(i, i + IDS_PER_QUERY))
  }
  return out
}

function parseTime(timestamp: string | null): number | undefined {
  const exposed = exposeUtcTimestamp(timestamp)
  const ms = exposed ? Date.parse(exposed) : Number.NaN
  return Number.isNaN(ms) ? undefined : ms
}

function isSettled(status: SessionRelationLiveStatus): status is SessionRelationSettledStatus {
  return status === 'completed' || status === 'failed' || status === 'circuit_broken'
}

/** What a completed dispatch's worker_done declared it still waits on; the Task result carries the report. */
export function awaitingOf(row: DispatchStateRow): SessionRelationAwaiting | undefined {
  if (row.status !== 'completed' || !row.task_result) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(row.task_result)
    const awaiting =
      typeof parsed === 'object' && parsed !== null && 'awaiting' in parsed
        ? parsed.awaiting
        : undefined
    return isSessionRelationAwaiting(awaiting) ? awaiting : undefined
  } catch {
    return undefined
  }
}

export function readDispatchRows(
  db: DbHandle,
  ids: readonly string[]
): Map<string, DispatchStateRow> {
  const rows = new Map<string, DispatchStateRow>()
  for (const chunk of chunks(ids)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns DispatchStateRow names.
    const found = db.db
      .prepare(
        `SELECT d.id AS id, d.run_id AS run_id, d.status AS status, d.last_failure AS last_failure,
                d.completed_at AS completed_at, t.result AS task_result,
                d.assignee_orca_session_id AS assignee_orca_session_id,
                d.creator_orca_session_id AS creator_orca_session_id,
                d.creator_pane_key AS creator_pane_key
         FROM dispatch_contexts d LEFT JOIN tasks t ON t.id = d.task_id
         WHERE d.id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as DispatchStateRow[]
    for (const row of found) {
      rows.set(row.id, row)
    }
  }
  return rows
}

type PendingQuestion = { id: string; body: string }

function readPendingQuestions(db: DbHandle, ids: readonly string[]): Map<string, PendingQuestion> {
  const questions = new Map<string, PendingQuestion>()
  for (const chunk of chunks(ids)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns named here.
    const found = db.db
      .prepare(
        `SELECT q.dispatch_id AS dispatch_id, q.message_id AS message_id, m.body AS body
         FROM question_threads q
         JOIN messages m ON m.id = q.message_id AND m.run_id = q.run_id
         WHERE q.status = 'pending' AND q.dispatch_id IN (${chunk.map(() => '?').join(',')})
         ORDER BY q.created_at ASC, q.rowid ASC`
      )
      .all(...chunk) as { dispatch_id: string; message_id: string; body: string }[]
    for (const row of found) {
      if (!questions.has(row.dispatch_id)) {
        questions.set(row.dispatch_id, { id: row.message_id, body: row.body })
      }
    }
  }
  return questions
}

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
  const pending = (await store.list()).filter((relation) => !relation.finalState)
  if (pending.length === 0) {
    return 0
  }
  const rows = readDispatchRows(
    db,
    pending.map((relation) => relation.dispatchId)
  )
  const entries: Parameters<SessionRelationStore['setFinalStates']>[0][number][] = []
  for (const relation of pending) {
    const row = rows.get(relation.dispatchId)
    if (!row || !isSettled(row.status)) {
      continue
    }
    const awaiting = awaitingOf(row)
    entries.push({
      dispatchId: relation.dispatchId,
      finalState: {
        status: row.status,
        endedAt: parseTime(row.completed_at) ?? Date.now(),
        ...(row.last_failure ? { failureReason: row.last_failure } : {}),
        ...(awaiting ? { awaiting } : {})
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
  const relations: SessionRelation[] = await store.list()
  if (!db || relations.length === 0) {
    return { relations }
  }
  try {
    const ids = relations.map((relation) => relation.dispatchId)
    const rows = readDispatchRows(db, ids)
    const openIds = ids.filter((id) => {
      const status = rows.get(id)?.status
      return status === 'pending' || status === 'dispatched'
    })
    let acceptances = new Map<string, SessionRelationAcceptance>()
    try {
      acceptances = readDispatchAcceptances(db, ids)
    } catch (error) {
      console.warn('[session-relations] could not read dispatch acceptances:', error)
    }
    let questions = new Map<string, PendingQuestion>()
    try {
      questions = readPendingQuestions(db, openIds)
    } catch (error) {
      console.warn('[session-relations] could not read pending questions:', error)
    }
    return {
      relations: relations.map((relation) => {
        // The database holds the acceptance while the row lives; the record's own copy covers it after.
        const accepted = acceptances.get(relation.dispatchId) ?? relation.acceptance
        const withAcceptance: SessionRelation = accepted
          ? { ...relation, acceptance: accepted }
          : relation
        const row = rows.get(relation.dispatchId)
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
          ...(coordinator ? { coordinator } : {})
        }
        return { ...withAcceptance, live }
      })
    }
  } catch (error) {
    console.warn('[session-relations] could not read dispatch state:', error)
    return { relations }
  }
}

/** The maintenance hook: keeps finished dispatches in the profile's relation records. */
export function archiveSettledDispatchOutcomesForProfile(db: DbHandle): Promise<number> {
  return archiveSettledDispatchOutcomes(
    db,
    getSessionRelationStore(getAppEnvironment().getPath('userData'))
  )
}
