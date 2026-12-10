import { describe, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../shared/session-relations/session-relation-types'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'
import {
  attachSessionRelationBoardFacts,
  mayHaveLiveWorker,
  type SessionRelationBoardSource
} from './session-relation-board-facts'
import { readSessionRelationItems } from './session-relation-board-items'

const rel = (dispatchId: string, live?: SessionRelationView['live']): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'p' },
  child: { agent: 'codex', sessionId: `c-${dispatchId}` },
  dispatchId,
  recordedAt: 1,
  ...(live ? { live } : {})
})

function worker(dispatchId: string, over: Partial<OrchestrationSessionWorker> = {}) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    dispatchId,
    activity: 'working',
    liveness: 'live',
    lastActivityAt: 500,
    ...over
  } as OrchestrationSessionWorker
}

describe('mayHaveLiveWorker', () => {
  it('reads only open dispatches and finished ones still waiting on the user', () => {
    expect(mayHaveLiveWorker(rel('a', { status: 'pending' }))).toBe(true)
    expect(mayHaveLiveWorker(rel('a', { status: 'dispatched' }))).toBe(true)
    expect(mayHaveLiveWorker(rel('a', { status: 'completed', awaiting: 'reply' }))).toBe(true)
    expect(mayHaveLiveWorker(rel('a', { status: 'completed' }))).toBe(false)
    expect(mayHaveLiveWorker(rel('a', { status: 'failed', failureReason: 'stopped' }))).toBe(false)
    expect(mayHaveLiveWorker(rel('a'))).toBe(false)
    expect(
      mayHaveLiveWorker({
        ...rel('a', { status: 'completed', awaiting: 'review' }),
        manualState: {
          status: 'completed',
          markedAt: 1,
          source: 'board',
          previous: { status: 'completed', awaiting: 'review' }
        }
      })
    ).toBe(false)
  })
})

describe('attachSessionRelationBoardFacts', () => {
  const relations = [
    rel('open', { status: 'dispatched' }),
    rel('done', { status: 'completed' }),
    rel('old')
  ]

  it('attaches worker status to open dispatches and items to any dispatch', async () => {
    const source: SessionRelationBoardSource = {
      readWorkers: vi.fn(async () => [
        worker('open', { progressNote: 'tests pass', progressUpdatedAt: 400 })
      ]),
      readItems: vi.fn(
        async () =>
          new Map([
            [
              'old',
              [{ uid: 'u', number: 3, title: 'Item', status: 'done' as const, ownerBotId: 'b' }]
            ]
          ])
      )
    }
    const { relations: out } = await attachSessionRelationBoardFacts({ relations }, source)
    expect(source.readWorkers).toHaveBeenCalledWith(['open'])
    expect(source.readItems).toHaveBeenCalledWith(['open', 'done', 'old'])
    expect(out[0].worker).toEqual({
      activity: 'working',
      liveness: 'live',
      lastActivityAt: 500,
      progressNote: 'tests pass',
      progressUpdatedAt: 400
    })
    expect(out[1]).toBe(relations[1])
    expect(out[2].items?.[0]).toMatchObject({ number: 3 })
  })

  it('keeps the relations as they were when a read fails or there is no runtime', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing: SessionRelationBoardSource = {
      readWorkers: async () => {
        throw new Error('down')
      },
      readItems: async () => {
        throw new Error('down')
      }
    }
    const result = { relations }
    expect(await attachSessionRelationBoardFacts(result, failing)).toBe(result)
    expect(await attachSessionRelationBoardFacts(result, null)).toBe(result)
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('reads no workers when nothing is open', async () => {
    const readWorkers = vi.fn(async () => [])
    await attachSessionRelationBoardFacts(
      { relations: [rel('done', { status: 'completed' })] },
      { readWorkers, readItems: async () => new Map() }
    )
    expect(readWorkers).not.toHaveBeenCalled()
  })
})

describe('readSessionRelationItems', () => {
  const record = (uid: string, number: number) => ({
    uid,
    number,
    title: `Item ${number}`,
    status: 'working' as const,
    ownerBotId: 'b1'
  })

  it('joins the item a dispatch started for with items linking any step of its chain', async () => {
    const store = {
      linksTo: vi.fn(async (_kind: string, refs: readonly string[]) =>
        refs.includes('first')
          ? [{ itemUid: 'u2', kind: 'dispatch', ref: 'first', addedEvent: 1 }]
          : []
      ),
      get: vi.fn(async (uid: string) =>
        uid === 'u1' ? record('u1', 1) : uid === 'u2' ? record('u2', 2) : null
      )
    }
    const items = await readSessionRelationItems(
      {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader calls only these two ops.
        store: store as never,
        lineage: (id) => (id === 'follow' ? ['follow', 'first'] : [id]),
        startedFor: (id) => (id === 'follow' || id === 'first' ? 'u1' : null)
      },
      ['follow', 'first', 'plain']
    )
    expect(store.linksTo).toHaveBeenCalledWith('dispatch', ['follow', 'first', 'plain'])
    expect(items.get('follow')?.map((item) => item.number)).toEqual([1, 2])
    expect(items.get('first')?.map((item) => item.number)).toEqual([1, 2])
    expect(items.has('plain')).toBe(false)
    expect(store.get).toHaveBeenCalledTimes(2)
  })

  it('reads nothing without an items store, and drops items that are gone', async () => {
    expect(
      await readSessionRelationItems(
        { store: null, lineage: (id) => [id], startedFor: () => 'u1' },
        ['a']
      )
    ).toEqual(new Map())
    const items = await readSessionRelationItems(
      {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader calls only these two ops.
        store: { linksTo: async () => [], get: async () => null } as never,
        lineage: (id) => [id],
        startedFor: () => 'gone'
      },
      ['a']
    )
    expect(items.size).toBe(0)
  })
})
