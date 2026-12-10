import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { SESSION_RELATIONS_FILE, SessionRelationStore } from './session-relation-store'

const relation = (child: string, over: Partial<SessionRelation> = {}): SessionRelation => ({
  parent: { agent: 'claude', sessionId: 'parent' },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: 100,
  ...over
})

describe('SessionRelationStore', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'session-relations-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads a file written before final states existed', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          {
            parent: { agent: 'claude', sessionId: 'p' },
            child: { agent: 'codex', sessionId: 'c' },
            dispatchId: 'd1',
            recordedAt: 7
          }
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list).toEqual([
      {
        parent: { agent: 'claude', sessionId: 'p' },
        child: { agent: 'codex', sessionId: 'c' },
        dispatchId: 'd1',
        recordedAt: 7
      }
    ])
    expect(list[0]).not.toHaveProperty('finalState')
  })

  it('fills the final state of a recorded dispatch and keeps it across a reload', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.record(relation('b'))
    const filled = await store.setFinalStates([
      {
        dispatchId: 'd-a',
        finalState: { status: 'failed', failureReason: 'tests failed', endedAt: 500 }
      }
    ])
    expect(filled).toBe(1)

    const reloaded = await new SessionRelationStore(dir).list()
    expect(reloaded.find((entry) => entry.child.sessionId === 'a')?.finalState).toEqual({
      status: 'failed',
      failureReason: 'tests failed',
      endedAt: 500
    })
    expect(reloaded.find((entry) => entry.child.sessionId === 'b')).not.toHaveProperty('finalState')
    expect(reloaded.find((entry) => entry.child.sessionId === 'a')).toMatchObject({
      dispatchId: 'd-a',
      recordedAt: 100
    })
  })

  it('never overwrites a final state or a recorded dispatch, and ignores unknown dispatches', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.setFinalStates([
      { dispatchId: 'd-a', finalState: { status: 'completed', endedAt: 1 } }
    ])
    const again = await store.setFinalStates([
      { dispatchId: 'd-a', finalState: { status: 'failed', endedAt: 2 } },
      { dispatchId: 'unknown', finalState: { status: 'completed', endedAt: 3 } }
    ])
    expect(again).toBe(0)
    expect(await store.record(relation('a', { recordedAt: 999 }))).toBe(false)
    const [only] = await store.list()
    expect(only).toMatchObject({ dispatchId: 'd-a', recordedAt: 100 })
    expect(only.finalState).toEqual({ status: 'completed', endedAt: 1 })
    expect(await store.list()).toHaveLength(1)
  })

  it('keeps every dispatch of the same pair, each with its own final state', async () => {
    const store = new SessionRelationStore(dir)
    expect(await store.record(relation('a'))).toBe(true)
    expect(await store.record(relation('a', { dispatchId: 'd-a-2', recordedAt: 200 }))).toBe(true)
    expect(
      await store.recordMany([
        relation('a', { dispatchId: 'd-a-2', recordedAt: 300 }),
        relation('a', { dispatchId: 'd-a-3', recordedAt: 300 })
      ])
    ).toBe(1)
    await store.setFinalStates([
      { dispatchId: 'd-a', finalState: { status: 'completed', endedAt: 150 } },
      { dispatchId: 'd-a-2', finalState: { status: 'completed', endedAt: 250, awaiting: 'review' } }
    ])
    const reloaded = await new SessionRelationStore(dir).list()
    expect(reloaded.map((entry) => [entry.dispatchId, entry.recordedAt])).toEqual([
      ['d-a', 100],
      ['d-a-2', 200],
      ['d-a-3', 300]
    ])
    expect(reloaded[0].finalState).toEqual({ status: 'completed', endedAt: 150 })
    expect(reloaded[1].finalState).toEqual({
      status: 'completed',
      endedAt: 250,
      awaiting: 'review'
    })
    expect(reloaded[2]).not.toHaveProperty('finalState')
  })

  it('reads awaiting only on a completed final state', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          { ...relation('a'), finalState: { status: 'completed', endedAt: 1, awaiting: 'reply' } },
          { ...relation('b'), finalState: { status: 'failed', endedAt: 2, awaiting: 'review' } },
          { ...relation('c'), finalState: { status: 'completed', endedAt: 3, awaiting: 'later' } }
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list.map((entry) => entry.finalState)).toEqual([
      { status: 'completed', endedAt: 1, awaiting: 'reply' },
      { status: 'failed', endedAt: 2 },
      { status: 'completed', endedAt: 3 }
    ])
  })

  it('does not rewrite the file when nothing was filled', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    const before = await readFile(join(dir, SESSION_RELATIONS_FILE), 'utf8')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await store.setFinalStates([])
    expect(await readFile(join(dir, SESSION_RELATIONS_FILE), 'utf8')).toBe(before)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('drops a malformed final state but keeps the record', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          {
            ...relation('a'),
            finalState: { status: 'exploded', endedAt: 'soon' }
          }
        ]
      })
    )
    const [entry] = await new SessionRelationStore(dir).list()
    expect(entry.child.sessionId).toBe('a')
    expect(entry).not.toHaveProperty('finalState')
  })
})
