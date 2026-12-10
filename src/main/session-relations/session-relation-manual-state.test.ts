import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { SessionRelationStore } from './session-relation-store'
import {
  parseManualStateArgs,
  setSessionRelationManualCompleted
} from './session-relation-manual-state'

const relation = (dispatchId: string, over: Partial<SessionRelation> = {}): SessionRelation => ({
  parent: { agent: 'claude', sessionId: 'parent' },
  child: { agent: 'codex', sessionId: `child-${dispatchId}` },
  dispatchId,
  recordedAt: 100,
  ...over
})

/** A dispatch table holding one row per entry; every other query (questions, siblings) finds nothing. */
function fakeDb(rows: Record<string, { status: string; last_failure?: string; result?: string }>) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the code under test only calls prepare().all().
  return {
    db: {
      prepare: (sql: string) => ({
        all: (...ids: string[]) =>
          sql.includes('FROM dispatch_contexts d')
            ? ids
                .filter((id) => rows[id])
                .map((id) => ({
                  id,
                  status: rows[id].status,
                  last_failure: rows[id].last_failure ?? null,
                  completed_at: null,
                  task_result: rows[id].result ?? null,
                  assignee_orca_session_id: null,
                  creator_orca_session_id: null,
                  creator_pane_key: null
                }))
            : []
      })
    }
  } as unknown as Parameters<typeof setSessionRelationManualCompleted>[0]
}

describe('setSessionRelationManualCompleted', () => {
  let dir: string
  let store: SessionRelationStore
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'session-relation-manual-'))
    store = new SessionRelationStore(dir)
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('marks a failed dispatch, keeps what it was, and the undo removes the mark', async () => {
    await store.record(
      relation('d1', { finalState: { status: 'failed', failureReason: 'stopped', endedAt: 5 } })
    )
    const db = fakeDb({ d1: { status: 'failed', last_failure: 'stopped' } })
    expect(
      await setSessionRelationManualCompleted(db, store, { dispatchId: 'd1', completed: true }, 42)
    ).toEqual({ ok: true })
    const [marked] = await new SessionRelationStore(dir).list()
    expect(marked.manualState).toEqual({
      status: 'completed',
      markedAt: 42,
      source: 'board',
      previous: { status: 'failed', failureReason: 'stopped' }
    })
    // A second mark keeps the first one's time.
    await setSessionRelationManualCompleted(db, store, { dispatchId: 'd1', completed: true }, 99)
    expect((await store.list())[0].manualState?.markedAt).toBe(42)

    expect(
      await setSessionRelationManualCompleted(db, store, { dispatchId: 'd1', completed: false })
    ).toEqual({ ok: true })
    const [cleared] = await new SessionRelationStore(dir).list()
    expect(cleared).not.toHaveProperty('manualState')
    expect(cleared.finalState?.status).toBe('failed')
  })

  it('refuses an open dispatch, one with an unanswered question, and one already completed', async () => {
    await store.recordMany([relation('pending'), relation('running'), relation('done')])
    const db = fakeDb({
      pending: { status: 'pending' },
      running: { status: 'dispatched' },
      done: { status: 'completed' }
    })
    const mark = (dispatchId: string) =>
      setSessionRelationManualCompleted(db, store, { dispatchId, completed: true })
    expect(await mark('pending')).toEqual({ ok: false, reason: 'pending' })
    expect(await mark('running')).toEqual({ ok: false, reason: 'running' })
    expect(await mark('done')).toEqual({ ok: false, reason: 'completed' })
    expect(await mark('missing')).toEqual({ ok: false, reason: 'unknown' })
    expect((await store.list()).some((entry) => entry.manualState)).toBe(false)
  })

  it('refuses a report waiting on review or reply, which Accept closes instead, and allows an archived record', async () => {
    await store.recordMany([relation('review'), relation('reply'), relation('archived')])
    const db = fakeDb({
      review: { status: 'completed', result: JSON.stringify({ awaiting: 'review' }) },
      reply: { status: 'completed', result: JSON.stringify({ awaiting: 'reply' }) }
    })
    for (const dispatchId of ['review', 'reply']) {
      expect(
        await setSessionRelationManualCompleted(db, store, { dispatchId, completed: true }, 1)
      ).toEqual({ ok: false, reason: 'awaiting' })
    }
    expect(
      await setSessionRelationManualCompleted(
        db,
        store,
        { dispatchId: 'archived', completed: true },
        1
      )
    ).toEqual({ ok: true })
    const previous = Object.fromEntries(
      (await store.list()).map((entry) => [entry.dispatchId, entry.manualState?.previous])
    )
    expect(previous).toEqual({
      review: undefined,
      reply: undefined,
      archived: { status: 'archived' }
    })
  })

  it('judges by the kept final state when the dispatch database is unavailable', async () => {
    await store.recordMany([
      relation('kept', { finalState: { status: 'circuit_broken', endedAt: 3 } }),
      relation('kept-done', { finalState: { status: 'completed', endedAt: 3 } })
    ])
    expect(
      await setSessionRelationManualCompleted(null, store, { dispatchId: 'kept', completed: true })
    ).toEqual({ ok: true })
    expect(
      await setSessionRelationManualCompleted(null, store, {
        dispatchId: 'kept-done',
        completed: true
      })
    ).toEqual({ ok: false, reason: 'completed' })
  })

  it('rejects a malformed request', async () => {
    expect(parseManualStateArgs(null)).toBeNull()
    expect(parseManualStateArgs({ dispatchId: '', completed: true })).toBeNull()
    expect(parseManualStateArgs({ dispatchId: 'd', completed: 'yes' })).toBeNull()
    expect(parseManualStateArgs({ dispatchId: 'd', completed: false })).toEqual({
      dispatchId: 'd',
      completed: false
    })
    expect(await setSessionRelationManualCompleted(null, store, { dispatchId: 7 })).toEqual({
      ok: false,
      reason: 'unknown'
    })
  })
})
