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
  it('sets, replaces and clears a board override, keeps it across a reload and beside a final state', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    const manualState = {
      status: 'completed' as const,
      markedAt: 900,
      source: 'board' as const,
      previous: { status: 'failed' as const, failureReason: 'stopped' }
    }
    expect(await store.setManualState('d-a', manualState)).toBe(true)
    expect(await store.setManualState('d-missing', manualState)).toBe(false)
    // A final state written later must not drop the override.
    await store.setFinalStates([
      {
        dispatchId: 'd-a',
        finalState: { status: 'failed', failureReason: 'stopped', endedAt: 800 }
      }
    ])
    const reloaded = await new SessionRelationStore(dir).list()
    expect(reloaded[0]).toMatchObject({
      manualState,
      finalState: { status: 'failed', failureReason: 'stopped', endedAt: 800 }
    })

    expect(await store.setManualState('d-a', null)).toBe(true)
    const cleared = await new SessionRelationStore(dir).list()
    expect(cleared[0]).not.toHaveProperty('manualState')
    expect(cleared[0]).toHaveProperty('finalState')
  })

  it('drops a malformed board override but keeps the record', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          {
            parent: { agent: 'claude', sessionId: 'p' },
            child: { agent: 'codex', sessionId: 'c' },
            dispatchId: 'd1',
            recordedAt: 7,
            manualState: { status: 'failed', markedAt: 1, previous: { status: 'failed' } }
          },
          {
            parent: { agent: 'claude', sessionId: 'p' },
            child: { agent: 'codex', sessionId: 'c2' },
            dispatchId: 'd2',
            recordedAt: 8,
            manualState: {
              status: 'completed',
              markedAt: 2,
              source: 'board',
              previous: { status: 'archived', awaiting: 'review' }
            }
          }
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list[0]).not.toHaveProperty('manualState')
    expect(list[1].manualState).toEqual({
      status: 'completed',
      markedAt: 2,
      source: 'board',
      previous: { status: 'archived' }
    })
  })

  it('keeps the follow-up that took a dispatch over, and never replaces it', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.record(relation('b'))
    const filled = await store.setFollowUps([
      { dispatchId: 'd-a', followUpDispatchId: 'ctx_next' },
      { dispatchId: 'd-b', followUpDispatchId: 'ctx_first' },
      { dispatchId: 'd-missing', followUpDispatchId: 'ctx-none' }
    ])
    expect(filled).toBe(2)
    expect(await store.setFollowUps([{ dispatchId: 'd-a', followUpDispatchId: 'ctx_other' }])).toBe(
      0
    )
    const byId = new Map(
      (await new SessionRelationStore(dir).list()).map((entry) => [entry.dispatchId, entry])
    )
    expect(byId.get('d-a')?.followUpDispatchId).toBe('ctx_next')
    expect(byId.get('d-b')?.followUpDispatchId).toBe('ctx_first')
  })

  it('reads the follow-up of a record, and drops a malformed one', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          { ...relation('a'), followUpDispatchId: 'ctx_next' },
          { ...relation('b'), followUpDispatchId: 42 },
          relation('c')
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list[0].followUpDispatchId).toBe('ctx_next')
    expect(list[1]).not.toHaveProperty('followUpDispatchId')
    expect(list[2]).not.toHaveProperty('followUpDispatchId')
  })

  it('reads the coordinator chat when present and ignores a workspace without a chat', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          { ...relation('a'), parentOrcaSessionId: 'orca-1', parentWorkspaceId: 'folder:w' },
          { ...relation('b'), parentWorkspaceId: 'folder:w' },
          { ...relation('c'), parentOrcaSessionId: 42 }
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list[0]).toMatchObject({ parentOrcaSessionId: 'orca-1', parentWorkspaceId: 'folder:w' })
    expect(list[1]).not.toHaveProperty('parentWorkspaceId')
    expect(list[2]).not.toHaveProperty('parentOrcaSessionId')
  })

  it('fills the coordinator chat once, adds a late workspace, and never replaces a recorded chat', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.record(relation('b', { parentOrcaSessionId: 'orca-b' }))
    await store.record(
      relation('c', { parentOrcaSessionId: 'orca-c', parentWorkspaceId: 'folder:c' })
    )
    const filled = await store.setParentChats([
      { dispatchId: 'd-a', parentOrcaSessionId: 'orca-a', parentWorkspaceId: null },
      { dispatchId: 'd-b', parentOrcaSessionId: 'orca-b', parentWorkspaceId: 'folder:b' },
      { dispatchId: 'd-c', parentOrcaSessionId: 'orca-other', parentWorkspaceId: 'folder:x' },
      { dispatchId: 'd-missing', parentOrcaSessionId: 'orca-x' }
    ])
    expect(filled).toBe(2)
    expect(await store.setParentChats([{ dispatchId: 'd-a', parentOrcaSessionId: 'orca-a' }])).toBe(
      0
    )
    const byId = new Map(
      (await new SessionRelationStore(dir).list()).map((entry) => [entry.dispatchId, entry])
    )
    expect(byId.get('d-a')?.parentOrcaSessionId).toBe('orca-a')
    expect(byId.get('d-a')).not.toHaveProperty('parentWorkspaceId')
    expect(byId.get('d-b')).toMatchObject({
      parentOrcaSessionId: 'orca-b',
      parentWorkspaceId: 'folder:b'
    })
    expect(byId.get('d-c')).toMatchObject({
      parentOrcaSessionId: 'orca-c',
      parentWorkspaceId: 'folder:c'
    })
  })
  it('reads the worker workspace in its bare form and the reserved host, and drops malformed ones', async () => {
    await writeFile(
      join(dir, SESSION_RELATIONS_FILE),
      JSON.stringify({
        version: 1,
        relations: [
          { ...relation('a'), childWorkspaceId: 'worktree:repo::/w/a', childHostId: 'ssh:box' },
          { ...relation('b'), childWorkspaceId: 'folder:b' },
          { ...relation('c'), childWorkspaceId: 7, childHostId: '' },
          relation('d')
        ]
      })
    )
    const list = await new SessionRelationStore(dir).list()
    expect(list[0]).toMatchObject({ childWorkspaceId: 'repo::/w/a', childHostId: 'ssh:box' })
    expect(list[1]?.childWorkspaceId).toBe('folder:b')
    expect(list[2]).not.toHaveProperty('childWorkspaceId')
    expect(list[2]).not.toHaveProperty('childHostId')
    expect(list[3]).toEqual(relation('d'))
  })

  it('fills a missing worker workspace once and never replaces a recorded one', async () => {
    const store = new SessionRelationStore(dir)
    await store.record(relation('a'))
    await store.record(relation('b', { childWorkspaceId: 'folder:kept' }))
    const filled = await store.setChildWorkspaces([
      { dispatchId: 'd-a', childWorkspaceId: 'worktree:repo::/w/a' },
      { dispatchId: 'd-b', childWorkspaceId: 'folder:other' },
      { dispatchId: 'd-missing', childWorkspaceId: 'folder:x' }
    ])
    expect(filled).toBe(1)
    expect(
      await store.setChildWorkspaces([{ dispatchId: 'd-a', childWorkspaceId: 'folder:y' }])
    ).toBe(0)
    const byId = new Map(
      (await new SessionRelationStore(dir).list()).map((entry) => [entry.dispatchId, entry])
    )
    expect(byId.get('d-a')?.childWorkspaceId).toBe('repo::/w/a')
    expect(byId.get('d-b')?.childWorkspaceId).toBe('folder:kept')
  })
})
