import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import {
  isSessionRelationAwaiting,
  type SessionRelationAwaiting,
  type SessionRelationLiveStatus,
  type SessionRelationSettledStatus
} from '../../shared/session-relations/session-relation-types'

export type DbHandle = Pick<OrchestrationDb, 'db'>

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
  /** The follow-up dispatch that took this dispatch's work over, when one names it. */
  follow_up_dispatch_id: string | null
}

// Stays well under SQLite's bound-variable limit.
const IDS_PER_QUERY = 400

export function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += IDS_PER_QUERY) {
    out.push(items.slice(i, i + IDS_PER_QUERY))
  }
  return out
}

export function parseTime(timestamp: string | null): number | undefined {
  const exposed = exposeUtcTimestamp(timestamp)
  const ms = exposed ? Date.parse(exposed) : Number.NaN
  return Number.isNaN(ms) ? undefined : ms
}

export function isSettled(
  status: SessionRelationLiveStatus
): status is SessionRelationSettledStatus {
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

/**
 * The dispatch rows as they stand now, each with the follow-up that took its work over. The follow-up is the row
 * that names this one in `follow_up_of_dispatch_id`; the board reads a dispatch with one as handed on.
 */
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
                d.creator_pane_key AS creator_pane_key,
                (SELECT f.id FROM dispatch_contexts f
                  WHERE f.follow_up_of_dispatch_id = d.id ORDER BY f.rowid ASC LIMIT 1) AS follow_up_dispatch_id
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

export type DispatchOriginRow = DispatchStateRow & {
  task_title: string | null
  creator_dispatch_id: string | null
}

/** The rows with each dispatch's title and the Dispatch that sent it, for the delivery reviews. */
export function readDispatchOriginRows(
  db: DbHandle,
  ids: readonly string[]
): Map<string, DispatchOriginRow> {
  const rows = readDispatchRows(db, ids)
  const found = new Map<string, DispatchOriginRow>()
  for (const chunk of chunks([...rows.keys()])) {
    const origins = db.db
      .prepare(
        `SELECT d.id AS id, d.creator_dispatch_id AS creator_dispatch_id, t.task_title AS task_title
         FROM dispatch_contexts d LEFT JOIN tasks t ON t.id = d.task_id
         WHERE d.id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk)
    for (const origin of origins) {
      const row = rows.get(String(origin.id))!
      found.set(row.id, {
        ...row,
        task_title: typeof origin.task_title === 'string' ? origin.task_title : null,
        creator_dispatch_id:
          typeof origin.creator_dispatch_id === 'string' ? origin.creator_dispatch_id : null
      })
    }
  }
  return found
}

export type PendingQuestion = { id: string; body: string }

/** The oldest question nobody answered yet, per dispatch: a question asked after the dispatch settled still waits. */
export function readPendingQuestions(
  db: DbHandle,
  ids: readonly string[]
): Map<string, PendingQuestion> {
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

/** The report's own words and file, from the Task result its worker_done wrote. */
export function reportOf(row: DispatchStateRow): {
  subject: string | null
  body: string
  reportPath: string | null
} {
  let parsed: unknown
  try {
    parsed = row.task_result ? JSON.parse(row.task_result) : null
  } catch {
    parsed = null
  }
  const field = (name: string): string | null => {
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const value: unknown = Reflect.get(parsed, name)
    return typeof value === 'string' && value ? value : null
  }
  return { subject: field('subject'), body: field('body') ?? '', reportPath: field('reportPath') }
}
