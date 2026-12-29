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
import { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import { createHookBlockEscalation } from './hook-block-escalation'

const WORKER = testOrcaSessionId('3c1f7a2e-9b4d-4e6a-8f20-6d5b1c9e7a41')
const COORDINATOR = testOrcaSessionId('8d2e4f60-1a3b-4c5d-9e7f-0a1b2c3d4e5f')
const SECRET = 'ZZBLOCKZZ original text'
const SENDER_NAME = 'ZZTITLEZZ boss'

let dir: string
let db: OrchestrationDb
let dispatchId: string
let runId: string
let clock: number
let sequence: number
let notified: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hook-block-'))
  db = new OrchestrationDb(':memory:')
  const run = db.runs.createRun({
    objective: 'ship it',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: COORDINATOR
  })
  runId = run.id
  const task = db.tasks.createTask({ runId, spec: 'fix the build' })
  dispatchId = db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: formatOrcaSessionAddress(WORKER),
    creator: { kind: 'session', orcaSessionId: COORDINATOR },
    maxDepth: Number.MAX_SAFE_INTEGER
  }).id
  clock = 1_000_000
  sequence = 10
  notified = []
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const newStore = () => new BoardHookBlockStore(dir)
async function reopened() {
  const store = newStore()
  await store.ready
  return store
}

function escalation(store = newStore()) {
  return {
    store,
    run: createHookBlockEscalation({
      store,
      getDb: () => db,
      notify: (handle) => notified.push(handle),
      sessionName: () => 'worker chat',
      botTarget: async () => null,
      now: () => clock
    })
  }
}

function prompt(from?: AgentJournalMessageItem['from']): AgentJournalRenderItem {
  return {
    itemId: `prompt-${sequence}`,
    revision: 1,
    sequence,
    observedAt: clock,
    turnScope: { kind: 'thread' },
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: SECRET }], from }
  }
}

function blocked(
  latest: AgentJournalRenderItem | null,
  reason = 'Deploys are frozen',
  scope: 'thread' | 'turn' = 'thread',
  taskNotification?: { taskId?: string }
) {
  sequence += 1
  const item: AgentJournalRenderItem = {
    itemId: `blocked-${sequence}`,
    revision: 1,
    sequence,
    observedAt: clock,
    turnScope: scope === 'thread' ? { kind: 'thread' } : { kind: 'turn', turnItemId: 'turn-1' },
    body: {
      kind: 'status',
      text: `Blocked by hook: ${reason}`,
      hookBlock: { reason, ...(taskNotification ? { taskNotification } : {}) }
    }
  }
  return {
    sessionId: WORKER,
    item,
    readLatestPrompt: async () => latest,
    readUndeliveredPrompt: async () => null
  }
}

const taskFrom = (): AgentJournalMessageItem['from'] => ({
  kind: 'agent',
  senders: [],
  orchestration: { message: 'task', runId, taskId: 'task_1', dispatchId }
})

const mailFrom = (messageId: string): AgentJournalMessageItem['from'] => ({
  kind: 'agent',
  senders: [
    {
      party: {
        address: 'term_boss',
        terminalHandle: 'term_boss',
        orcaSessionId: null
      },
      name: SENDER_NAME
    }
  ],
  orchestration: {
    message: 'mail-notice',
    mailbox: formatOrcaSessionAddress(WORKER),
    dispatchId,
    messages: [{ messageId, runId, from: 'term_boss' }]
  }
})

it('tells the dispatcher once, without the blocked text, and merges repeats', async () => {
  const { store, run } = escalation()
  await run(blocked(prompt(taskFrom())))
  const [message] = db.db.prepare(`SELECT * FROM messages WHERE payload LIKE '%hookBlocked%'`).all()
  expect(message).toMatchObject({
    to_handle: `run:${runId}`,
    type: 'escalation',
    priority: 'high',
    from_handle: formatOrcaSessionAddress(WORKER),
    subject: expect.stringMatching(/^Input blocked by hook/),
    body: expect.stringContaining(`orca_session_id:${WORKER}`)
  })
  expect(message).toMatchObject({ body: expect.stringContaining('Deploys are frozen') })
  expect(JSON.stringify(message)).not.toContain('ZZBLOCKZZ')
  expect(message).toMatchObject({
    subject: 'Input blocked by hook: worker chat'
  })
  expect(store.active()).toMatchObject([
    {
      inputKind: 'task',
      count: 1,
      suppressed: null,
      dispatchId,
      source: { dispatchId, taskId: 'task_1' }
    }
  ])

  clock += 60_000
  await run(blocked(prompt(taskFrom())))
  expect(store.active()[0]).toMatchObject({ count: 2 })
  expect(
    db.db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE payload LIKE '%hookBlocked%'`).get()
  ).toEqual({ n: 1 })

  clock += 3 * 60_000
  await run(blocked(prompt(taskFrom())))
  expect(store.active()[0]).toMatchObject({ count: 1 })
  expect(notified).toHaveLength(2)
})

it('handles one blocked row once, across a restart', async () => {
  const first = escalation()
  const input = blocked(prompt(taskFrom()))
  await first.run(input)
  await first.store.flush()
  const second = escalation()
  await second.run(input)
  expect(second.store.active()).toMatchObject([{ count: 1 }])
  expect(notified).toHaveLength(1)
})

it('does not escalate a blocked notice again, but records it', async () => {
  const { store, run } = escalation()
  await run(blocked(prompt(taskFrom())))
  const notice = db.db.prepare(`SELECT id FROM messages WHERE payload LIKE '%hookBlocked%'`).get()
  const noticeId = typeof notice?.id === 'string' ? notice.id : ''
  clock += 10 * 60_000
  await run(blocked(prompt(mailFrom(noticeId)), 'Another reason'))
  expect(notified).toHaveLength(1)
  expect(store.active()[0]).toMatchObject({
    inputKind: 'mail',
    notified: null,
    suppressed: 'notice-blocked',
    source: { messageIds: [noticeId], from: [SENDER_NAME] }
  })
})

it('stays silent for a person typing, and names a task notification by its task id', async () => {
  const { store, run } = escalation()
  await run(blocked(prompt(undefined)))
  expect(store.active()).toEqual([])
  expect(notified).toEqual([])

  await run(blocked(null, 'Frozen', 'turn', { taskId: 'bq1' }))
  expect(store.active()[0]).toMatchObject({
    inputKind: 'task-notification',
    source: { taskId: 'bq1' }
  })
})

it('records no-dispatcher when a session has no open dispatch and no bot', async () => {
  const { store, run } = escalation()
  const input = {
    ...blocked(prompt(taskFrom())),
    sessionId: testOrcaSessionId('11111111-2222-4333-8444-555555555555')
  }
  await run(input)
  expect(store.active()[0]).toMatchObject({ suppressed: 'no-dispatcher', notified: null })
})

it('keeps a dismissal across restarts and shows a later block again', async () => {
  const { store, run } = escalation()
  await run(blocked(prompt(taskFrom())))
  expect(store.clear(WORKER, clock)).toBe(true)
  expect(store.clear(WORKER, clock)).toBe(false)
  expect(store.active()).toEqual([])
  await store.flush()
  expect((await reopened()).active()).toEqual([])

  clock += 1000
  await run(blocked(prompt(taskFrom())))
  expect(store.active()).toMatchObject([{ count: 1 }])
  await store.flush()
  expect((await reopened()).active()).toMatchObject([{ count: 1 }])
})

it('records two different deliveries blocked together separately and tells about both', async () => {
  const { store, run } = escalation()
  await run(blocked(prompt(taskFrom())))
  clock += 30_000
  await run(blocked(prompt(mailFrom('msg_second'))))
  expect(notified).toHaveLength(2)
  expect(store.active()).toMatchObject([{ inputKind: 'mail', count: 1 }])
  await store.flush()
  const saved = (await reopened()).active()
  expect(saved).toMatchObject([{ inputKind: 'mail', count: 1 }])

  // The same mail blocked again is one delivery: counted, not announced again.
  clock += 30_000
  await run(blocked(prompt(mailFrom('msg_second'))))
  expect(store.active()).toMatchObject([{ inputKind: 'mail', count: 2 }])
  expect(notified).toHaveLength(2)
  expect(
    db.db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE payload LIKE '%hookBlocked%'`).get()
  ).toEqual({ n: 2 })
})
