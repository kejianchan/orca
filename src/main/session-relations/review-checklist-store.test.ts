import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  REVIEW_CHECKLIST_STATE_FILE,
  ReviewChecklistStore,
  findReviewEntryRecord,
  parseReviewBoardState
} from './review-checklist-store'
import {
  dispatchReviewEntries,
  markReviewEntries,
  parseReviewDispatchArgs
} from './review-checklist-dispatch'
import type { ReviewChecklistRuntime } from './review-checklist-runtime'

const BOT = { kind: 'bot', botId: 'b1', botName: 'Starting Bot', chat: 'new' } as const

describe('ReviewChecklistStore', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'review-checklist-store-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('records dispatches per workspace and entry, and keeps them across restarts', async () => {
    const store = new ReviewChecklistStore(dir)
    const dispatch = { at: 5, target: BOT, sessionId: 's1', checklist: '~/c.md' }
    expect(
      await store.recordDispatch(
        'worktree:repo::/w/a',
        [{ key: 'R-0001', fingerprint: 'f1' }],
        dispatch
      )
    ).toBe(true)
    const reopened = new ReviewChecklistStore(dir)
    expect(await reopened.list()).toEqual({
      'repo::/w/a': { 'R-0001': { fingerprint: 'f1', dispatches: [dispatch], wontfix: null } }
    })
  })

  it('finds an entry dispatched from an older checklist by fingerprint and moves it to its new id', async () => {
    const store = new ReviewChecklistStore(dir)
    const dispatch = { at: 5, target: BOT, sessionId: null, checklist: '~/old.md' }
    await store.recordDispatch('repo::/w/a', [{ key: 'fp:f1', fingerprint: 'f1' }], dispatch)
    const state = await store.list()
    expect(
      findReviewEntryRecord(state['repo::/w/a'], { key: 'R-0001', fingerprint: 'f1' })
    ).toEqual({
      fingerprint: 'f1',
      dispatches: [dispatch],
      wontfix: null
    })
    await store.setWontfix('repo::/w/a', [{ key: 'R-0001', fingerprint: 'f1' }], true, 9)
    expect(await store.list()).toEqual({
      'repo::/w/a': { 'R-0001': { fingerprint: 'f1', dispatches: [dispatch], wontfix: { at: 9 } } }
    })
    await store.setWontfix('repo::/w/a', [{ key: 'R-0001', fingerprint: 'f1' }], false)
    expect((await store.list())['repo::/w/a']['R-0001'].wontfix).toBeNull()
  })

  it('refuses an empty workspace id', async () => {
    const store = new ReviewChecklistStore(dir)
    expect(await store.setWontfix('  ', [{ key: 'R-1', fingerprint: 'f' }], true)).toBe(false)
  })

  it('sets an unreadable file aside instead of overwriting it', async () => {
    await writeFile(join(dir, REVIEW_CHECKLIST_STATE_FILE), '{nope')
    const store = new ReviewChecklistStore(dir)
    expect(await store.list()).toEqual({})
    expect((await readdir(dir)).some((name) => name.includes('.corrupt-'))).toBe(true)
  })

  it('drops broken records when parsing', () => {
    expect(parseReviewBoardState('[]')).toBeNull()
    expect(
      parseReviewBoardState(
        JSON.stringify({
          workspaces: {
            'repo::/w/a': {
              ok: { fingerprint: 'f', dispatches: [{ at: 1, target: { kind: 'x' } }] },
              bad: { dispatches: [] }
            }
          }
        })
      )
    ).toEqual({ 'repo::/w/a': { ok: { fingerprint: 'f', dispatches: [], wontfix: null } } })
  })
})

function fakeRuntime(overrides: Partial<ReviewChecklistRuntime> = {}): ReviewChecklistRuntime {
  return {
    readLinkedItems: async () => new Map(),
    deliverToBot: vi.fn(async () => ({ sessionId: 'chat-1' })),
    launchWorker: vi.fn(async () => ({ sessionId: 'agent-1' })),
    ...overrides
  }
}

const MESSAGE = (key: string) => ({
  subject: `修复 ${key}`,
  body: '正文',
  entries: [{ key, fingerprint: `fp-${key}` }]
})

describe('dispatchReviewEntries', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'review-checklist-dispatch-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('refuses malformed arguments without sending anything', async () => {
    const runtime = fakeRuntime()
    const store = new ReviewChecklistStore(dir)
    expect(parseReviewDispatchArgs({ workspaceId: 'repo::/w', messages: [] })).toBeNull()
    expect(
      await dispatchReviewEntries(runtime, store, {
        workspaceId: 'repo::/w',
        checklistPath: '/c.md',
        target: { kind: 'worker', agent: 'claude; rm -rf', workspaceId: 'repo::/w' },
        messages: [MESSAGE('R-1')]
      })
    ).toEqual({ ok: false, sent: 0, reason: 'invalid_arguments' })
    expect(runtime.launchWorker).not.toHaveBeenCalled()
  })

  it('sends each message to the bot as one turn and records its entries as dispatched', async () => {
    const runtime = fakeRuntime()
    const store = new ReviewChecklistStore(dir)
    const outcome = await dispatchReviewEntries(
      runtime,
      store,
      {
        workspaceId: 'worktree:repo::/w',
        checklistPath: '/c.md',
        target: BOT,
        messages: [MESSAGE('R-1'), MESSAGE('R-2')]
      },
      () => 7
    )
    expect(outcome).toEqual({ ok: true, sent: 2, sessionIds: ['chat-1', 'chat-1'] })
    expect(runtime.deliverToBot).toHaveBeenCalledWith({
      botId: 'b1',
      chat: 'new',
      subject: '修复 R-1',
      text: '修复 R-1\n\n正文'
    })
    const state = await store.list()
    expect(Object.keys(state['repo::/w'])).toEqual(['R-1', 'R-2'])
    expect(state['repo::/w']['R-2'].dispatches[0]).toMatchObject({ at: 7, sessionId: 'chat-1' })
  })

  it('stops at the first failure and keeps what was already sent recorded', async () => {
    let calls = 0
    const runtime = fakeRuntime({
      launchWorker: async () => {
        calls += 1
        if (calls === 2) {
          throw new Error('agent launch refused')
        }
        return { sessionId: null }
      }
    })
    const store = new ReviewChecklistStore(dir)
    const outcome = await dispatchReviewEntries(runtime, store, {
      workspaceId: 'repo::/w',
      checklistPath: '/c.md',
      target: { kind: 'worker', agent: 'claude', workspaceId: 'repo::/w' },
      messages: [MESSAGE('R-1'), MESSAGE('R-2'), MESSAGE('R-3')]
    })
    expect(outcome).toEqual({ ok: false, sent: 1, reason: 'agent launch refused' })
    expect(Object.keys((await store.list())['repo::/w'])).toEqual(['R-1'])
  })

  it('reports a missing runtime', async () => {
    const outcome = await dispatchReviewEntries(null, new ReviewChecklistStore(dir), {
      workspaceId: 'repo::/w',
      checklistPath: '/c.md',
      target: BOT,
      messages: [MESSAGE('R-1')]
    })
    expect(outcome).toEqual({ ok: false, sent: 0, reason: 'runtime_unavailable' })
  })

  it("marks and unmarks won't fix", async () => {
    const store = new ReviewChecklistStore(dir)
    const entries = [{ key: 'R-1', fingerprint: 'f' }]
    expect(
      await markReviewEntries(store, { workspaceId: 'repo::/w', entries, wontfix: true }, 3)
    ).toEqual({
      ok: true
    })
    expect((await store.list())['repo::/w']['R-1'].wontfix).toEqual({ at: 3 })
    expect(await markReviewEntries(store, { workspaceId: 'repo::/w', entries })).toEqual({
      ok: false,
      reason: 'invalid_arguments'
    })
  })
})
