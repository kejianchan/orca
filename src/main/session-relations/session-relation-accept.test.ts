import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { SessionRelationStore } from './session-relation-store'
import {
  acceptSessionRelationDispatch,
  parseAcceptArgs,
  unacceptedAwaiting
} from './session-relation-accept'
import { unacceptedLinkedDispatches } from './session-relation-unaccepted'
import { listSessionRelationsWithLiveState } from './session-relation-dispatch-state'
import {
  DISPATCH_ACCEPTANCES_SCHEMA_SQL,
  getDispatchAcceptance
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'

const relation = (dispatchId: string, over: Partial<SessionRelation> = {}): SessionRelation => ({
  parent: { agent: 'claude', sessionId: 'parent' },
  child: { agent: 'codex', sessionId: `child-${dispatchId}` },
  dispatchId,
  recordedAt: 100,
  ...over
})

type Handle = { db: SyncDatabase }

function makeDb(dir: string): Handle {
  const db = new SyncDatabase(join(dir, 'orchestration.db'))
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, home_database TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, task_title TEXT, result TEXT);
    CREATE TABLE dispatch_contexts (
      id TEXT PRIMARY KEY, run_id TEXT, task_id TEXT, status TEXT, last_failure TEXT,
      completed_at TEXT, assignee_orca_session_id TEXT, creator_orca_session_id TEXT,
      creator_pane_key TEXT, follow_up_of_dispatch_id TEXT
    );
    CREATE TABLE question_threads (message_id TEXT, run_id TEXT, dispatch_id TEXT, status TEXT, created_at TEXT);
    CREATE TABLE messages (id TEXT, run_id TEXT, body TEXT);
    CREATE TABLE federated_dispatches (dispatch_id TEXT PRIMARY KEY);
    CREATE TABLE remote_dispatch_attachments (dispatch_id TEXT PRIMARY KEY);
    ${DISPATCH_ACCEPTANCES_SCHEMA_SQL}
  `)
  return { db }
}

function addDispatch(
  handle: Handle,
  id: string,
  status: string,
  result: Record<string, string> | null,
  followUpOf: string | null = null
): void {
  handle.db
    .prepare('INSERT INTO tasks (id, result) VALUES (?, ?)')
    .run(`task-${id}`, result ? JSON.stringify(result) : null)
  handle.db
    .prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, status, completed_at, follow_up_of_dispatch_id)
       VALUES (?, 'run-1', ?, ?, '2026-12-10 08:00:00', ?)`
    )
    .run(id, `task-${id}`, status, followUpOf)
}

describe('acceptSessionRelationDispatch', () => {
  let dir: string
  let store: SessionRelationStore
  let handle: Handle
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'session-relation-accept-'))
    store = new SessionRelationStore(dir)
    handle = makeDb(dir)
  })
  afterEach(async () => {
    handle.db.close()
    await rm(dir, { recursive: true, force: true })
  })

  const accept = (dispatchId: string, over: { note?: string; accepted?: boolean } = {}) =>
    acceptSessionRelationDispatch(
      handle,
      store,
      {
        dispatchId,
        accepted: over.accepted ?? true,
        ...(over.note ? { note: over.note } : {}),
        by: 'bot:Starting',
        source: 'cli'
      },
      1000
    )

  it('records a review-awaiting dispatch in the database and mirrors it on the relation record', async () => {
    addDispatch(handle, 'd1', 'completed', { awaiting: 'review' })
    await store.record(relation('d1'))
    const result = await accept('d1', { note: 'looks good' })
    const expected = {
      kind: 'accepted',
      awaiting: 'review',
      at: 1000,
      by: 'bot:Starting',
      note: 'looks good',
      source: 'cli'
    }
    expect(result).toEqual({ ok: true, dispatchId: 'd1', acceptance: expected, duplicate: false })
    expect(getDispatchAcceptance(handle, 'd1')).toEqual(expected)
    expect((await store.list())[0].acceptance).toEqual(expected)
    // The copy survives a reload of the relations file.
    expect((await new SessionRelationStore(dir).list())[0].acceptance).toEqual(expected)
    expect(unacceptedAwaiting(handle, 'd1')).toBeUndefined()
  })

  it('records a reply-awaiting dispatch as answered', async () => {
    addDispatch(handle, 'd2', 'completed', { awaiting: 'reply' })
    const result = await accept('d2')
    expect(result).toMatchObject({ ok: true, acceptance: { kind: 'answered', awaiting: 'reply' } })
  })

  it('keeps the first record when accepted again, and the undo removes both copies', async () => {
    addDispatch(handle, 'd1', 'completed', { awaiting: 'review' })
    await store.record(relation('d1'))
    await accept('d1', { note: 'first' })
    const again = await acceptSessionRelationDispatch(
      handle,
      store,
      { dispatchId: 'd1', accepted: true, note: 'second', by: 'board', source: 'board' },
      2000
    )
    expect(again).toMatchObject({
      ok: true,
      duplicate: true,
      acceptance: { at: 1000, note: 'first' }
    })

    expect(await accept('d1', { accepted: false })).toEqual({
      ok: true,
      dispatchId: 'd1',
      duplicate: false
    })
    expect(getDispatchAcceptance(handle, 'd1')).toBeUndefined()
    expect((await store.list())[0].acceptance).toBeUndefined()
    expect(unacceptedAwaiting(handle, 'd1')).toBe('review')
    // Nothing left to undo.
    expect(await accept('d1', { accepted: false })).toMatchObject({ ok: true, duplicate: true })
  })

  it('accepts after the 24-hour cleanup from the kept final state, writing only the record', async () => {
    await store.record(
      relation('gone', { finalState: { status: 'completed', endedAt: 5, awaiting: 'review' } })
    )
    const result = await accept('gone')
    expect(result).toMatchObject({ ok: true, acceptance: { kind: 'accepted' } })
    expect(getDispatchAcceptance(handle, 'gone')).toBeUndefined()
    expect((await store.list())[0].acceptance).toMatchObject({ kind: 'accepted', at: 1000 })
  })

  it('refuses what does not wait on the user, is still open, failed, remote or unknown', async () => {
    addDispatch(handle, 'plain', 'completed', { outcome: 'succeeded' })
    addDispatch(handle, 'open', 'dispatched', null)
    addDispatch(handle, 'failed', 'failed', null)
    addDispatch(handle, 'remote', 'completed', { awaiting: 'review' })
    handle.db.prepare('INSERT INTO federated_dispatches (dispatch_id) VALUES (?)').run('remote')
    expect(await accept('plain')).toEqual({ ok: false, reason: 'not_awaiting' })
    expect(await accept('open')).toEqual({ ok: false, reason: 'running' })
    expect(await accept('failed')).toEqual({ ok: false, reason: 'failed' })
    expect(await accept('remote')).toEqual({ ok: false, reason: 'remote' })
    expect(await accept('missing')).toEqual({ ok: false, reason: 'unknown' })
    expect(getDispatchAcceptance(handle, 'plain')).toBeUndefined()
  })

  it('shows the database acceptance on the board even when the record copy is missing', async () => {
    addDispatch(handle, 'd1', 'completed', { awaiting: 'review' })
    // Accepted for a dispatch the relation store did not know yet; recorded afterwards.
    await accept('d1')
    await store.record(relation('d1'))
    const { relations } = await listSessionRelationsWithLiveState(handle, store)
    expect(relations[0].acceptance).toMatchObject({ kind: 'accepted', at: 1000 })
    expect(relations[0].live).toMatchObject({ status: 'completed', awaiting: 'review' })
  })
})

describe('unacceptedLinkedDispatches', () => {
  let dir: string
  let handle: Handle
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'session-relation-unaccepted-'))
    handle = makeDb(dir)
  })
  afterEach(async () => {
    handle.db.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('lists linked dispatches and their follow-ups that still wait on the user', async () => {
    addDispatch(handle, 'first', 'completed', { awaiting: 'review' })
    addDispatch(handle, 'follow', 'completed', { awaiting: 'reply' }, 'first')
    addDispatch(handle, 'done', 'completed', { outcome: 'succeeded' }, 'follow')
    addDispatch(handle, 'other', 'completed', { awaiting: 'review' })
    const store = new SessionRelationStore(dir)
    await acceptSessionRelationDispatch(handle, store, {
      dispatchId: 'other',
      accepted: true,
      by: 'board',
      source: 'board'
    })
    expect(unacceptedLinkedDispatches(handle, ['first', 'other'])).toEqual([
      { dispatchId: 'first', awaiting: 'review' },
      { dispatchId: 'follow', awaiting: 'reply' }
    ])
  })
})

describe('parseAcceptArgs', () => {
  it('rejects a malformed request and drops a blank note', () => {
    expect(parseAcceptArgs(null)).toBeNull()
    expect(parseAcceptArgs({ dispatchId: '', accepted: true })).toBeNull()
    expect(parseAcceptArgs({ dispatchId: 'd', accepted: 'yes' })).toBeNull()
    expect(parseAcceptArgs({ dispatchId: 'd', accepted: true, note: 5 })).toBeNull()
    expect(parseAcceptArgs({ dispatchId: 'd', accepted: true, note: '  ' })).toEqual({
      dispatchId: 'd',
      accepted: true
    })
  })
})
