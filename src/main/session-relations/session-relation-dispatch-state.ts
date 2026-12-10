import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type {
  SessionRelation,
  SessionRelationLiveState,
  SessionRelationLiveStatus,
  SessionRelationSettledStatus,
  SessionRelationsResult
} from '../../shared/session-relations/session-relation-types'
import { getSessionRelationStore, type SessionRelationStore } from './session-relation-store'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'

type DbHandle = Pick<OrchestrationDb, 'db'>

type DispatchStateRow = {
  id: string
  status: SessionRelationLiveStatus
  last_failure: string | null
  completed_at: string | null
}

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

function readDispatchRows(db: DbHandle, ids: readonly string[]): Map<string, DispatchStateRow> {
  const rows = new Map<string, DispatchStateRow>()
  for (const chunk of chunks(ids)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns DispatchStateRow names.
    const found = db.db
      .prepare(
        `SELECT id, status, last_failure, completed_at FROM dispatch_contexts
         WHERE id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as DispatchStateRow[]
    for (const row of found) {
      rows.set(row.id, row)
    }
  }
  return rows
}

function readPendingQuestions(db: DbHandle, ids: readonly string[]): Map<string, string> {
  const questions = new Map<string, string>()
  for (const chunk of chunks(ids)) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns named here.
    const found = db.db
      .prepare(
        `SELECT q.dispatch_id AS dispatch_id, m.body AS body
         FROM question_threads q
         JOIN messages m ON m.id = q.message_id AND m.run_id = q.run_id
         WHERE q.status = 'pending' AND q.dispatch_id IN (${chunk.map(() => '?').join(',')})
         ORDER BY q.created_at ASC, q.rowid ASC`
      )
      .all(...chunk) as { dispatch_id: string; body: string }[]
    for (const row of found) {
      if (!questions.has(row.dispatch_id)) {
        questions.set(row.dispatch_id, row.body)
      }
    }
  }
  return questions
}

/** Copies the outcome of finished dispatches into the permanent relation records, ahead of the dispatch rows' retirement. */
export async function archiveSettledDispatchOutcomes(
  db: DbHandle,
  store: SessionRelationStore
): Promise<number> {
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
    entries.push({
      parent: relation.parent,
      child: relation.child,
      finalState: {
        status: row.status,
        endedAt: parseTime(row.completed_at) ?? Date.now(),
        ...(row.last_failure ? { failureReason: row.last_failure } : {})
      }
    })
  }
  return entries.length > 0 ? store.setFinalStates(entries) : 0
}

/** Relations with each dispatch's current state attached; a null database (none yet, or closed) attaches nothing. */
export async function listSessionRelationsWithLiveState(
  db: DbHandle | null,
  store: SessionRelationStore
): Promise<SessionRelationsResult> {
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
    let questions = new Map<string, string>()
    try {
      questions = readPendingQuestions(db, openIds)
    } catch (error) {
      console.warn('[session-relations] could not read pending questions:', error)
    }
    return {
      relations: relations.map((relation) => {
        const row = rows.get(relation.dispatchId)
        if (!row) {
          return relation
        }
        const endedAt = isSettled(row.status) ? parseTime(row.completed_at) : undefined
        const pendingQuestion = questions.get(relation.dispatchId)
        const live: SessionRelationLiveState = {
          status: row.status,
          ...(row.last_failure && isSettled(row.status) ? { failureReason: row.last_failure } : {}),
          ...(endedAt === undefined ? {} : { endedAt }),
          ...(pendingQuestion ? { pendingQuestion } : {})
        }
        return { ...relation, live }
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
