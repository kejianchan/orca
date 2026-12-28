import {
  acceptanceKindFor,
  type SessionRelationAcceptance,
  type SessionRelationAcceptBlock,
  type SessionRelationAcceptResult,
  type SessionRelationLiveState
} from '../../shared/session-relations/session-relation-types'
import { sessionRelationAcceptEligibility } from '../../shared/session-relations/session-relation-manual-state'
import { pluginSenderAddress } from '../../shared/orchestration/mailbox/plugin-sender'
import {
  deleteDispatchAcceptance,
  getDispatchAcceptance,
  recordDispatchAcceptance
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  bumpOwnerMark,
  dropDeferredReviews
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { awaitingOf, readDispatchRows } from './session-relation-dispatch-rows'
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
  /** The chat it was recorded or removed in, and whether that chat's agent did it itself. */
  chat?: { sessionId: string; agent: boolean }
}

/** The person's own record or undo outranks a choice still waiting for its follow-up to start. */
function dropKeptChoices(db: DbHandle | null, dispatchId: string): void {
  if (db) {
    dropDeferredReviews(db, dispatchId)
    bumpOwnerMark(db, dispatchId)
  }
}

/** Shows the change in chats without holding the record up; loaded on call to keep the chat host out of this rule. */
function reportReviewChange(
  db: DbHandle | null,
  store: SessionRelationStore,
  change: {
    dispatchId: string
    acceptance: SessionRelationAcceptance | null
    chat?: { sessionId: string; agent: boolean }
  }
): void {
  void Promise.all([import('./chat-reviews'), import('./review-chat-lines')])
    .then(async ([{ notifyChatReviewsChanged }, { noteReviewChange }]) => {
      notifyChatReviewsChanged()
      if (db) {
        await noteReviewChange(db, store, change)
      }
    })
    .catch((error: unknown) => {
      console.warn('[session-relations] could not show a record in its chat:', error)
    })
}

/** A dispatch whose worker runs on a paired server; its state lives there, so the first version refuses it. */
export function isRemoteDispatch(db: DbHandle, dispatchId: string, runId: string | null): boolean {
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
): { dispatchId: string; accepted: boolean; note?: string; chatSessionId?: string } | null {
  if (typeof args !== 'object' || args === null) {
    return null
  }
  const dispatchId = 'dispatchId' in args ? args.dispatchId : undefined
  const accepted = 'accepted' in args ? args.accepted : undefined
  const note = 'note' in args ? args.note : undefined
  const chatSessionId = 'chatSessionId' in args ? args.chatSessionId : undefined
  if (
    typeof dispatchId !== 'string' ||
    dispatchId.length === 0 ||
    dispatchId.length > MAX_DISPATCH_ID_LENGTH ||
    typeof accepted !== 'boolean' ||
    (note !== undefined && (typeof note !== 'string' || note.length > MAX_ACCEPT_NOTE_LENGTH)) ||
    (chatSessionId !== undefined &&
      (typeof chatSessionId !== 'string' || chatSessionId.length > MAX_DISPATCH_ID_LENGTH))
  ) {
    return null
  }
  return {
    dispatchId,
    accepted,
    ...(typeof note === 'string' && note.trim() ? { note } : {}),
    ...(chatSessionId ? { chatSessionId } : {})
  }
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
    dropKeptChoices(db, dispatchId)
    const removedRow = row && db ? deleteDispatchAcceptance(db, dispatchId) : false
    const hadCopy = Boolean(relation?.acceptance)
    if (relation) {
      await store.setAcceptance(dispatchId, null)
    }
    if (removedRow || hadCopy) {
      reportReviewChange(db, store, { dispatchId, acceptance: null, chat: request.chat })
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
  dropKeptChoices(db, dispatchId)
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
  if (!duplicate) {
    reportReviewChange(db, store, { dispatchId, acceptance, chat: request.chat })
  }
  return { ok: true, dispatchId, acceptance, duplicate }
}

export type PluginAcceptRequest = {
  dispatchId: string
  /** False removes the acceptance this plugin recorded. */
  accepted: boolean
  note?: string
  /** The calling plugin, named by Orca. */
  pluginKey: string
}

export type PluginAcceptResult =
  | {
      ok: true
      /** Whether this call changed the record. */
      changed: boolean
      /** Whether the record there is now, or the one just removed, is this plugin's. */
      own: boolean
    }
  | {
      ok: false
      reason: Exclude<SessionRelationAcceptBlock, 'question'> | 'awaits_reply' | 'not_own'
    }

/**
 * A plugin's acceptance on the person's behalf, recorded as `plugin:<key>`. Narrower than the board and the CLI: only
 * a dispatch waiting on review is recorded, and only the plugin's own record is removed. The source stays `cli`: the
 * acceptance table checks it, and `by` already tells who recorded.
 */
export async function acceptPluginSessionRelationDispatch(
  db: DbHandle | null,
  store: SessionRelationStore,
  request: PluginAcceptRequest,
  now: number = Date.now()
): Promise<PluginAcceptResult> {
  const { dispatchId } = request
  const by = pluginSenderAddress(request.pluginKey)
  const relation = (await store.list()).find((entry) => entry.dispatchId === dispatchId)
  const row = db ? readDispatchRows(db, [dispatchId]).get(dispatchId) : undefined
  if (!row && !relation) {
    return { ok: false, reason: 'unknown' }
  }
  if (db && isRemoteDispatch(db, dispatchId, row?.run_id ?? null)) {
    return { ok: false, reason: 'remote' }
  }

  if (!request.accepted) {
    let result: PluginAcceptResult = { ok: true, changed: false, own: false }
    // Why inside the store's step: the person may accept again while this runs, and theirs must stay.
    await store.removeAcceptanceIf(dispatchId, (copy) => {
      const stored = db ? getDispatchAcceptance(db, dispatchId) : undefined
      const records = [stored, copy].filter((record) => record !== undefined)
      if (records.length === 0) {
        return false
      }
      if (records.some((record) => record.by !== by)) {
        result = { ok: false, reason: 'not_own' }
        return false
      }
      if (db) {
        deleteDispatchAcceptance(db, dispatchId)
      }
      dropKeptChoices(db, dispatchId)
      result = { ok: true, changed: true, own: true }
      return true
    })
    if (result.ok && result.changed) {
      reportReviewChange(db, store, { dispatchId, acceptance: null })
    }
    return result
  }

  const awaiting = row ? awaitingOf(row) : undefined
  const eligibility = sessionRelationAcceptEligibility({
    live: row ? { status: row.status, ...(awaiting ? { awaiting } : {}) } : undefined,
    finalState: relation?.finalState
  })
  // A reply is the person's answer, which a plugin cannot give for them.
  if (eligibility.ok && eligibility.awaiting === 'reply') {
    return { ok: false, reason: 'awaits_reply' }
  }
  const recorded = await acceptSessionRelationDispatch(
    db,
    store,
    {
      dispatchId,
      accepted: true,
      ...(request.note ? { note: request.note } : {}),
      by,
      source: 'cli'
    },
    now
  )
  if (!recorded.ok) {
    return { ok: false, reason: recorded.reason === 'question' ? 'running' : recorded.reason }
  }
  // Read what is stored: another writer may have recorded first.
  const copy = (await store.list()).find((entry) => entry.dispatchId === dispatchId)?.acceptance
  const kept = (db ? getDispatchAcceptance(db, dispatchId) : undefined) ?? copy
  const own = kept?.by === by
  return { ok: true, changed: own && !recorded.duplicate, own }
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
