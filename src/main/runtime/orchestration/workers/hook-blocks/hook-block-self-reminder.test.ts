import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { formatOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { HOOK_BLOCK_REMINDER_SENDER } from '../../../../../shared/orchestration/mailbox/hook-block-reminder-sender'
import { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import { createHookBlockEscalation } from './hook-block-escalation'

const WORKER = testOrcaSessionId('3c1f7a2e-9b4d-4e6a-8f20-6d5b1c9e7a41')
const COORDINATOR = testOrcaSessionId('8d2e4f60-1a3b-4c5d-9e7f-0a1b2c3d4e5f')
const LONE = testOrcaSessionId('11111111-2222-4333-8444-555555555555')
const SECRET = 'ZZBLOCKZZ /Users/someone/secret/path.txt'
const REASON = 'ZZREASONZZ deploys are frozen'

let dir: string
let db: OrchestrationDb
let dispatchId: string
let runId: string
let sequence: number
let notified: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hook-block-remind-'))
  db = new OrchestrationDb(':memory:')
  runId = db.runs.createRun({
    objective: 'ship it',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: COORDINATOR
  }).id
  const task = db.tasks.createTask({ runId, spec: 'fix the build' })
  dispatchId = db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: formatOrcaSessionAddress(WORKER),
    creator: { kind: 'session', orcaSessionId: COORDINATOR },
    maxDepth: Number.MAX_SAFE_INTEGER
  }).id
  sequence = 10
  notified = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function escalation(store = new BoardHookBlockStore(dir)) {
  return {
    store,
    run: createHookBlockEscalation({
      store,
      getDb: () => db,
      notify: (handle) => notified.push(handle),
      sessionName: () => 'worker chat',
      botTarget: async () => null,
      now: () => 1_000_000 + sequence * 1000
    })
  }
}

type Mark = { taskNotification?: { taskId?: string }; noticeCopy?: true }

/** A block inside a turn: the provider's own notice (when marked) or an undelivered journaled delivery. */
function blocked(sessionId: string, mark: Mark, undelivered?: AgentJournalMessageItem['from']) {
  sequence += 1
  const item: AgentJournalRenderItem = {
    itemId: `blocked-${sequence}`,
    revision: 1,
    sequence,
    observedAt: 1,
    turnScope: { kind: 'turn', turnItemId: 'turn-1' },
    body: {
      kind: 'status',
      text: `Blocked by hook: ${REASON}`,
      hookBlock: { reason: REASON, ...mark }
    }
  }
  const prompt: AgentJournalMessageItem | null = undelivered
    ? { kind: 'message', role: 'user', blocks: [{ type: 'text', text: SECRET }], from: undelivered }
    : null
  return {
    sessionId,
    item,
    readLatestPrompt: async () => null,
    readUndeliveredPrompt: async () => prompt
  }
}

const reminders = () =>
  db.db.prepare(`SELECT * FROM messages WHERE from_handle = ?`).all(HOOK_BLOCK_REMINDER_SENDER)

it('reminds a blocked worker through its dispatch mailbox, once per task, without leaking text', async () => {
  const { store, run } = escalation()
  await run(blocked(WORKER, { taskNotification: { taskId: 'bq1' } }))
  const [reminder] = reminders()
  expect(reminder).toMatchObject({
    to_handle: `dispatch:${dispatchId}`,
    id: expect.stringMatching(/^msg_hookblock_remind_/),
    body: expect.stringContaining('background task or subagent bq1')
  })
  const text = JSON.stringify(reminder)
  expect(text).not.toMatch(/ZZREASONZZ|ZZBLOCKZZ|\/Users/)
  // The dispatcher is told as before.
  expect(
    db.db
      .prepare(`SELECT to_handle FROM messages WHERE subject LIKE 'Input blocked by hook%'`)
      .all()
  ).toEqual([{ to_handle: `run:${runId}` }])
  expect(store.active()[0]).toMatchObject({
    inputKind: 'task-notification',
    reminded: {
      to: `dispatch:${dispatchId}`,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the reminder fixture is known to have an id.
      messageId: (reminder as { id: string }).id
    }
  })

  // Blocked again later, and after a restart (new instance, same db): not reminded again.
  sequence += 1000
  await run(blocked(WORKER, { taskNotification: { taskId: 'bq1' } }))
  await store.flush()
  const restarted = escalation()
  await restarted.run(blocked(WORKER, { taskNotification: { taskId: 'bq1' } }))
  expect(reminders()).toHaveLength(1)

  await restarted.run(blocked(WORKER, { taskNotification: { taskId: 'bq2' } }))
  expect(reminders()).toHaveLength(2)
})

it('reminds a session that is no worker, and still does when nobody can be told', async () => {
  const { store, run } = escalation()
  await run(blocked(LONE, { taskNotification: {} }))
  expect(reminders()).toMatchObject([
    {
      to_handle: formatOrcaSessionAddress(LONE),
      body: expect.stringContaining('your background task or subagent was blocked')
    }
  ])
  expect(store.active()[0]).toMatchObject({
    suppressed: 'no-dispatcher',
    notified: null,
    reminded: { to: formatOrcaSessionAddress(LONE) }
  })
})

it('does not remind for other kinds of block or for a copied notice', async () => {
  const { store, run } = escalation()
  await run(
    blocked(
      WORKER,
      {},
      {
        kind: 'agent',
        senders: [],
        orchestration: { message: 'task', runId, taskId: 'task_1', dispatchId }
      }
    )
  )
  await run(blocked(WORKER, { taskNotification: { taskId: 'bq9' }, noticeCopy: true }))
  expect(reminders()).toEqual([])
  expect(store.active()[0]).not.toHaveProperty('reminded')
})

it('does not escalate or remind again when the reminder itself is blocked', async () => {
  const { store, run } = escalation()
  await run(blocked(WORKER, { taskNotification: { taskId: 'bq1' } }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the reminder fixtures are known to have ids.
  const [reminder] = reminders() as { id: string }[]
  const told = notified.length
  await run(
    blocked(
      WORKER,
      {},
      {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: formatOrcaSessionAddress(WORKER),
          dispatchId,
          messages: [{ messageId: reminder.id, runId, from: HOOK_BLOCK_REMINDER_SENDER }]
        }
      }
    )
  )
  expect(notified).toHaveLength(told)
  expect(reminders()).toHaveLength(1)
  expect(store.active()[0]).toMatchObject({
    inputKind: 'mail',
    suppressed: 'notice-blocked'
  })
})

it('keeps the record when the reminder cannot be sent', async () => {
  const store = new BoardHookBlockStore(dir)
  const run = createHookBlockEscalation({
    store,
    getDb: () => null,
    notify: () => {},
    sessionName: () => null,
    botTarget: async () => null
  })
  await run(blocked(WORKER, { taskNotification: { taskId: 'bq1' } }))
  expect(store.active()[0]).toMatchObject({ inputKind: 'task-notification' })
  expect(store.active()[0]).not.toHaveProperty('reminded')
})
