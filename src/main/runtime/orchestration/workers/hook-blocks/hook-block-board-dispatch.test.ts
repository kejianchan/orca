import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { BoardDispatchBlockedEvent } from '../../../../../shared/session-relations/board-dispatch'
import type { ReviewDispatchTarget } from '../../../../../shared/session-relations/review-checklist-board'
import { BoardDispatchLedger } from '../../../../session-relations/board-dispatch-ledger'
import { BoardDispatchReconciler } from '../../../../session-relations/board-dispatch-reconciler'
import { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { createHookBlockEscalation } from './hook-block-escalation'

const TEXT = '修复 w 审查清单 1 项\n\n正文 ~/code/a.ts'
const HOME_BOT: ReviewDispatchTarget = { kind: 'bot', botId: 'b1', botName: 'Bot', chat: 'home' }
const WORKER: ReviewDispatchTarget = { kind: 'worker', agent: 'claude', workspaceId: 'repo::/w' }

let dir: string
let clock: number
let events: BoardDispatchBlockedEvent[]
let store: BoardHookBlockStore
let dispatches: BoardDispatchReconciler
let run: ReturnType<typeof createHookBlockEscalation>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'board-dispatch-'))
  clock = 1_000_000
  events = []
  store = new BoardHookBlockStore(dir)
  dispatches = new BoardDispatchReconciler({
    ledger: new BoardDispatchLedger(dir),
    store,
    makeRootOf: () => (id) => id,
    botIdOf: (id) => (id.startsWith('bot-') ? 'b1' : null),
    onBlocked: (event) => events.push(event),
    now: () => clock
  })
  run = createHookBlockEscalation({
    store,
    getDb: () => null,
    notify: () => {},
    sessionName: () => null,
    botTarget: async () => null,
    dispatches,
    now: () => clock
  })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

let sequence = 10
/** `adjacent`: the refused prompt sits right before the block, which a person's own message looks like. */
function blocked(sessionId: string, adjacent: boolean, text: string = TEXT) {
  sequence += 10
  const prompt: AgentJournalRenderItem = {
    itemId: `prompt-${sequence}`,
    revision: 1,
    sequence,
    observedAt: clock,
    turnScope: { kind: 'thread' },
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] }
  }
  const item: AgentJournalRenderItem = {
    itemId: `blocked-${sequence}`,
    revision: 1,
    sequence: sequence + (adjacent ? 1 : 5),
    observedAt: clock,
    turnScope: adjacent ? { kind: 'thread' } : { kind: 'turn', turnItemId: 'turn-1' },
    body: { kind: 'status', text: 'Blocked by hook', hookBlock: { reason: 'sensitive path' } }
  }
  return {
    sessionId,
    item,
    readLatestPrompt: async () => prompt,
    readUndeliveredPrompt: async () => null
  }
}

const send = async (target: ReviewDispatchTarget, sessionId: string | null) =>
  dispatches.register({ target, subject: '修复', text: TEXT, segments: [], sessionId })

it.each([
  ['adjacent, which reads as a person', true],
  ['not adjacent, which reads as unknown', false]
])('reports a blocked bot-home dispatch (%s) through the board only', async (_name, adjacent) => {
  const record = await send(HOME_BOT, 'bot-home')
  clock += 5_000
  await run(blocked('bot-home', adjacent))
  expect(store.active()).toMatchObject([
    {
      inputKind: 'board-dispatch',
      source: { boardDispatchId: record.id },
      notified: null,
      suppressed: 'board-banner'
    }
  ])
  expect(events).toEqual([
    { id: record.id, targetName: 'Bot', subject: '修复', reason: 'sensitive path' }
  ])
  expect(dispatches.get(record.id)).toMatchObject({
    status: 'blocked',
    blockReason: 'sensitive path'
  })
})

it('matches a block that arrives before the dispatch knows its chat', async () => {
  const record = await send(WORKER, null)
  clock += 5_000
  await run(blocked('worker-chat', true))
  expect(store.active()).toEqual([])
  expect(events).toEqual([])
  await dispatches.attachSession(record.id, 'worker-chat')
  expect(store.active()).toMatchObject([{ sessionId: 'worker-chat', inputKind: 'board-dispatch' }])
  expect(events).toHaveLength(1)
})

it('keeps a block of an unrelated chat as it was', async () => {
  await send(WORKER, 'worker-chat')
  await run(blocked('other-chat', false))
  expect(store.active()).toMatchObject([
    { inputKind: 'unknown', suppressed: 'no-dispatcher', notified: null }
  ])
  expect(events).toEqual([])
})

it('widens the window only for the dispatched text', async () => {
  await send(WORKER, 'worker-chat')
  clock += 30 * 60_000
  await run(blocked('worker-chat', true, 'something else'))
  expect(events).toEqual([])
  await run(blocked('worker-chat', true))
  expect(events).toHaveLength(1)
})
