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

  it('fills the final state of a recorded pair and keeps it across a reload', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.record(relation('b'))
    const filled = await store.setFinalStates([
      {
        parent: { agent: 'claude', sessionId: 'parent' },
        child: { agent: 'codex', sessionId: 'a' },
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

  it('never overwrites a final state or the first-written pair, and ignores unknown pairs', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.setFinalStates([
      {
        parent: { agent: 'claude', sessionId: 'parent' },
        child: { agent: 'codex', sessionId: 'a' },
        finalState: { status: 'completed', endedAt: 1 }
      }
    ])
    const again = await store.setFinalStates([
      {
        parent: { agent: 'claude', sessionId: 'parent' },
        child: { agent: 'codex', sessionId: 'a' },
        finalState: { status: 'failed', endedAt: 2 }
      },
      {
        parent: { agent: 'claude', sessionId: 'parent' },
        child: { agent: 'codex', sessionId: 'unknown' },
        finalState: { status: 'completed', endedAt: 3 }
      }
    ])
    expect(again).toBe(0)
    expect(await store.record(relation('a', { dispatchId: 'other', recordedAt: 999 }))).toBe(false)
    const [only] = await store.list()
    expect(only).toMatchObject({ dispatchId: 'd-a', recordedAt: 100 })
    expect(only.finalState).toEqual({ status: 'completed', endedAt: 1 })
    expect(await store.list()).toHaveLength(1)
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
