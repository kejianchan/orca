import { describe, expect, it, vi } from 'vitest'
import { ReviewChecklistDb } from './review-checklist-db'
import {
  dispatchReviewEntries,
  markReviewEntries,
  parseReviewDispatchArgs
} from './review-checklist-dispatch'
import type { ReviewChecklistRuntime } from './review-checklist-runtime'
import { reviewDraftFromJson } from './review-checklist-draft'
import { writeReview } from './review-checklist-submit'

const BOT = { kind: 'bot', botId: 'b1', botName: 'Starting Bot', chat: 'new' } as const
const WORKSPACE = 'repo::/w'

function fakeRuntime(overrides: Partial<ReviewChecklistRuntime> = {}): ReviewChecklistRuntime {
  return {
    workspaceDirOf: () => null,
    readLinkedItems: async () => new Map(),
    deliverToBot: vi.fn(async () => ({ sessionId: 'chat-1' })),
    launchWorker: vi.fn(async () => ({ sessionId: 'agent-1' })),
    ...overrides
  }
}

function dbWithRevision(): { db: ReviewChecklistDb; checklistId: string } {
  const db = ReviewChecklistDb.open(':memory:')
  const draft = reviewDraftFromJson(
    {
      workspaceName: 'w',
      reviewedAt: '2026-12-10',
      commits: { a: 'c1' },
      entries: [{ tag: 'P1', title: 't', location: 'a/B.java:1', repos: 'a' }]
    },
    null,
    0
  )
  const { id } = writeReview(db, draft, {
    workspaceKey: WORKSPACE,
    reviewer: { botId: null, botName: null, sessionId: null },
    now: 0,
    dryRun: false,
    dropMissing: false,
    source: 'cli',
    sourcePath: null
  })
  return { db, checklistId: id }
}

const MESSAGE = (key: string) => ({
  subject: `修复 ${key}`,
  body: '正文',
  entries: [{ key, fingerprint: `fp-${key}` }]
})

describe('dispatchReviewEntries', () => {
  it('refuses malformed arguments and an unknown revision without sending anything', async () => {
    const runtime = fakeRuntime()
    const { db, checklistId } = dbWithRevision()
    expect(parseReviewDispatchArgs({ workspaceId: WORKSPACE, messages: [] })).toBeNull()
    expect(
      await dispatchReviewEntries(runtime, db, {
        workspaceId: WORKSPACE,
        checklistId,
        target: { kind: 'worker', agent: 'claude; rm -rf', workspaceId: WORKSPACE },
        messages: [MESSAGE('R-1')]
      })
    ).toEqual({ ok: false, sent: 0, reason: 'invalid_arguments' })
    expect(
      await dispatchReviewEntries(runtime, db, {
        workspaceId: WORKSPACE,
        checklistId: 'rc_missing',
        target: BOT,
        messages: [MESSAGE('R-1')]
      })
    ).toEqual({ ok: false, sent: 0, reason: 'unknown_checklist' })
    expect(runtime.launchWorker).not.toHaveBeenCalled()
    expect(runtime.deliverToBot).not.toHaveBeenCalled()
  })

  it('sends each message to the bot as one turn and records its entries as dispatched', async () => {
    const runtime = fakeRuntime()
    const { db, checklistId } = dbWithRevision()
    const outcome = await dispatchReviewEntries(
      runtime,
      db,
      {
        workspaceId: `worktree:${WORKSPACE}`,
        checklistId,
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
    const state = db.boardState()[WORKSPACE]
    expect(Object.keys(state)).toEqual(['R-1', 'R-2'])
    expect(state['R-2'].dispatches[0]).toEqual({
      at: 7,
      target: BOT,
      sessionId: 'chat-1',
      checklist: checklistId
    })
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
    const { db, checklistId } = dbWithRevision()
    const outcome = await dispatchReviewEntries(runtime, db, {
      workspaceId: WORKSPACE,
      checklistId,
      target: { kind: 'worker', agent: 'claude', workspaceId: WORKSPACE },
      messages: [MESSAGE('R-1'), MESSAGE('R-2'), MESSAGE('R-3')]
    })
    expect(outcome).toEqual({ ok: false, sent: 1, reason: 'agent launch refused' })
    expect(Object.keys(db.boardState()[WORKSPACE])).toEqual(['R-1'])
  })

  it('reports a missing runtime', async () => {
    const { db, checklistId } = dbWithRevision()
    expect(
      await dispatchReviewEntries(null, db, {
        workspaceId: WORKSPACE,
        checklistId,
        target: BOT,
        messages: [MESSAGE('R-1')]
      })
    ).toEqual({ ok: false, sent: 0, reason: 'runtime_unavailable' })
  })

  it("marks and unmarks won't fix", () => {
    const { db } = dbWithRevision()
    const entries = [{ key: 'R-1', fingerprint: 'f' }]
    expect(markReviewEntries(db, { workspaceId: WORKSPACE, entries, wontfix: true }, 3)).toEqual({
      ok: true
    })
    expect(db.boardState()[WORKSPACE]['R-1'].wontfix).toEqual({ at: 3 })
    expect(markReviewEntries(db, { workspaceId: WORKSPACE, entries, wontfix: false })).toEqual({
      ok: true
    })
    expect(db.boardState()).toEqual({})
    expect(markReviewEntries(db, { workspaceId: WORKSPACE, entries })).toEqual({
      ok: false,
      reason: 'invalid_arguments'
    })
  })

  it('records a merged message against each of its workspaces and keeps the sending in step', async () => {
    const runtime = fakeRuntime()
    const { db, checklistId } = dbWithRevision()
    const other = writeReview(
      db,
      reviewDraftFromJson(
        {
          workspaceName: 'v',
          reviewedAt: '2026-12-10',
          commits: { a: 'c1' },
          entries: [{ tag: 'P2', title: 'u', repos: 'a' }]
        },
        null,
        0
      ),
      {
        workspaceKey: 'repo::/v',
        reviewer: { botId: null, botName: null, sessionId: null },
        now: 0,
        dryRun: false,
        dropMissing: false,
        source: 'cli',
        sourcePath: null
      }
    ).id
    const args = {
      workspaceId: WORKSPACE,
      checklistId,
      target: BOT,
      messages: [
        {
          subject: '合并',
          body: '两节',
          entries: [],
          targets: [
            { workspaceId: WORKSPACE, checklistId, entries: [{ key: 'R-1', fingerprint: 'fa' }] },
            {
              workspaceId: 'repo::/v',
              checklistId: other,
              entries: [{ key: 'R-1', fingerprint: 'fb' }]
            }
          ]
        }
      ]
    }
    expect(parseReviewDispatchArgs(args)?.messages[0].entries).toEqual([
      { key: 'R-1', fingerprint: 'fa' },
      { key: 'R-1', fingerprint: 'fb' }
    ])
    expect(await dispatchReviewEntries(runtime, db, args, () => 4)).toEqual({
      ok: true,
      sent: 1,
      sessionIds: ['chat-1']
    })
    expect(runtime.deliverToBot).toHaveBeenCalledTimes(1)
    const state = db.boardState()
    expect(state[WORKSPACE]['R-1'].dispatches[0].checklist).toBe(checklistId)
    expect(state['repo::/v']['R-1'].dispatches[0]).toEqual({
      at: 4,
      target: BOT,
      sessionId: 'chat-1',
      checklist: other
    })

    const crossed = structuredClone(args)
    crossed.messages[0].targets[1].checklistId = checklistId
    expect(await dispatchReviewEntries(runtime, db, crossed)).toEqual({
      ok: false,
      sent: 0,
      reason: 'unknown_checklist'
    })
    expect(runtime.deliverToBot).toHaveBeenCalledTimes(1)
    expect(
      parseReviewDispatchArgs({
        ...args,
        target: { kind: 'worker', agent: 'claude', workspaceId: WORKSPACE }
      })
    ).toBeNull()
  })
})
