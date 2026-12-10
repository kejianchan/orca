import {
  acceptanceKindFor,
  type SessionRelationAcceptance,
  type SessionRelationAcceptResult,
  type SessionRelationLiveState
} from '../../shared/session-relations/session-relation-types'
import { sessionRelationAcceptEligibility } from '../../shared/session-relations/session-relation-manual-state'
import {
  deleteDispatchAcceptance,
  getDispatchAcceptance,
  recordDispatchAcceptance
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { awaitingOf, readDispatchRows } from './session-relation-dispatch-state'
import type { SessionRelationStore } from './session-relation-store'

type DbHandle = Pick<OrchestrationDb, 'db'>

const MAX_DISPATCH_ID_LENGTH = 256
export const MAX_ACCEPT_NOTE_LENGTH = 2000

export type AcceptDispatchRequest = {
  dispatchId: string
  /** False removes an earlier acceptance. */
  accepted: boolean
  note?: string
  by: string
  source: 'cli' | 'board'
}

/** A dispatch whose worker runs on a paired server; its state lives there, so the first version refuses it. */
function isRemoteDispatch(db: DbHandle, dispatchId: string, runId: string | null): boolean {
  const has = (sql: string, value: string): boolean => {
    try {
      return db.db.prepare(sql).get(value) !== undefined
    } catch {
      return false
    }
  }
  return (
    has('SELECT 1 FROM federated_dispatches WHERE dispatch_id = ?', dispatchId) ||
    has('SELECT 1 FROM remote_dispatch_attachments WHERE dispatch_id = ?', dispatchId) ||
    (runId !== null && has("SELECT 1 FROM runs WHERE id = ? AND home_database = 'remote'", runId))
  )
}

/** The IPC payload, checked: the renderer is not trusted to send a well-formed one. */
export function parseAcceptArgs(
  args: unknown
): { dispatchId: string; accepted: boolean; note?: string } | null {
  if (typeof args !== 'object' || args === null) {
    return null
  }
  const dispatchId = 'dispatchId' in args ? args.dispatchId : undefined
  const accepted = 'accepted' in args ? args.accepted : undefined
  const note = 'note' in args ? args.note : undefined
  if (
    typeof dispatchId !== 'string' ||
    dispatchId.length === 0 ||
    dispatchId.length > MAX_DISPATCH_ID_LENGTH ||
    typeof accepted !== 'boolean' ||
    (note !== undefined && (typeof note !== 'string' || note.length > MAX_ACCEPT_NOTE_LENGTH))
  ) {
    return null
  }
  return { dispatchId, accepted, ...(typeof note === 'string' && note.trim() ? { note } : {}) }
}

/**
 * Records, or removes, the user's formal acceptance of a finished dispatch that waited on review or a reply. The
 * dispatch's real state is re-read here: only a completed dispatch whose report declared `--awaiting` qualifies, from
 * its live row or, after the 24-hour cleanup, the relation record's final state. The orchestration database holds the
 * acceptance while the row exists and the relation record keeps a copy; the worker is never told or woken.
 */
export async function acceptSessionRelationDispatch(
  db: DbHandle | null,
  store: SessionRelationStore,
  request: AcceptDispatchRequest,
  now: number = Date.now()
): Promise<SessionRelationAcceptResult> {
  const { dispatchId } = request
  if (!dispatchId || dispatchId.length > MAX_DISPATCH_ID_LENGTH) {
    return { ok: false, reason: 'unknown' }
  }
  const row = db ? readDispatchRows(db, [dispatchId]).get(dispatchId) : undefined
  const relation = (await store.list()).find((entry) => entry.dispatchId === dispatchId)
  if (!row && !relation) {
    return { ok: false, reason: 'unknown' }
  }
  if (db && isRemoteDispatch(db, dispatchId, row?.run_id ?? null)) {
    return { ok: false, reason: 'remote' }
  }
  const stored = row && db ? getDispatchAcceptance(db, dispatchId) : undefined

  if (!request.accepted) {
    const removedRow = row && db ? deleteDispatchAcceptance(db, dispatchId) : false
    const hadCopy = Boolean(relation?.acceptance)
    if (relation) {
      await store.setAcceptance(dispatchId, null)
    }
    return { ok: true, dispatchId, duplicate: !removedRow && !hadCopy }
  }

  const awaiting = row ? awaitingOf(row) : undefined
  const live: SessionRelationLiveState | undefined = row
    ? { status: row.status, ...(awaiting ? { awaiting } : {}) }
    : undefined
  const eligibility = sessionRelationAcceptEligibility({ live, finalState: relation?.finalState })
  if (!eligibility.ok) {
    return eligibility
  }
  const existing = stored ?? relation?.acceptance
  if (existing) {
    // Keep the copy in step when only the database had it.
    if (relation && !relation.acceptance) {
      await store.setAcceptance(dispatchId, existing)
    }
    return { ok: true, dispatchId, acceptance: existing, duplicate: true }
  }
  const note = request.note?.trim()
  const fresh: SessionRelationAcceptance = {
    kind: acceptanceKindFor(eligibility.awaiting),
    awaiting: eligibility.awaiting,
    at: now,
    by: request.by,
    ...(note ? { note: note.slice(0, MAX_ACCEPT_NOTE_LENGTH) } : {}),
    source: request.source
  }
  let acceptance = fresh
  let duplicate = false
  if (row && db) {
    const recorded = recordDispatchAcceptance(db, dispatchId, row.run_id, fresh)
    acceptance = recorded.acceptance
    duplicate = recorded.duplicate
  }
  if (relation) {
    await store.setAcceptance(dispatchId, acceptance)
  }
  return { ok: true, dispatchId, acceptance, duplicate }
}

/** Whether a completed dispatch still waits on the user: its awaiting value, unless it has been accepted. */
export function unacceptedAwaiting(
  db: DbHandle,
  dispatchId: string
): SessionRelationAcceptance['awaiting'] | undefined {
  const row = readDispatchRows(db, [dispatchId]).get(dispatchId)
  const awaiting = row ? awaitingOf(row) : undefined
  if (!awaiting) {
    return undefined
  }
  return getDispatchAcceptance(db, dispatchId) ? undefined : awaiting
}
