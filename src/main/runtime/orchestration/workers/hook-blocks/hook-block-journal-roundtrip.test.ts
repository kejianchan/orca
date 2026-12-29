import { mkdtempSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { claudeProviderHandle } from '../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalMessageItem,
  type AgentJournalRenderItem
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { createTrackedJournalOpener } from '../../../../native-chat/agent-session-journal/store-lifecycle/journal-host-database-test-support'
import { testEventSinkLogging } from '../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-logger.test-fixture'
import {
  setHookBlockedInputListener,
  type HookBlockedInput
} from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'
import { createDeferredStructuredAgentSessionEventSink } from '../../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { claudeInformationalRowBody } from '../../../../claude/structured/journal/claude-informational-row'
import { agentSessionSendBodyFingerprint } from '../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import { testOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { formatOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { classifyBlockedInput } from './hook-block-input'
import { createHookBlockEscalation } from './hook-block-escalation'

const journals = createTrackedJournalOpener()
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  setHookBlockedInputListener(null)
  for (const cleanup of cleanups.splice(0)) {
    await cleanup()
  }
})

async function openChat() {
  const root = await mkdtemp(join(tmpdir(), 'orca-hook-block-'))
  const journal = await journals.open({
    identity: {
      sessionId: 'chat',
      workspaceId: 'workspace-1',
      hostId: 'local',
      agent: 'claude',
      providerHandle: claudeProviderHandle('claude-session-1', null)
    },
    stateDirectory: root,
    now: () => 1_800_000_000_000
  })
  const deferred = createDeferredStructuredAgentSessionEventSink(testEventSinkLogging('chat'))
  deferred.bind({ journal, fence: 1, publish: () => {} })
  cleanups.push(async () => {
    deferred.close()
    await journals.closeAll()
    await rm(root, { recursive: true, force: true })
  })
  const reported: HookBlockedInput[] = []
  setHookBlockedInputListener((input) => reported.push(input))
  return { journal, deferred, reported }
}

it('reports a committed hook block with the delivery it refused, through the real journal sink', async () => {
  const { deferred, reported } = await openChat()
  const options = { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  deferred.sink.appendItem(
    { provider: 'orca', clientMessageId: 'delivery' },
    {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'ZZBLOCKZZ brief' }],
      from: {
        kind: 'agent',
        senders: [],
        orchestration: { message: 'task', runId: 'run_1', taskId: 'task_1', dispatchId: 'dsp_1' }
      }
    },
    options
  )
  deferred.sink.appendItem(
    { provider: 'orca', clientMessageId: 'blocked-notice' },
    {
      kind: 'status',
      tone: 'warning',
      text: 'Blocked by hook: Deploys are frozen',
      hookBlock: { reason: 'Deploys are frozen' }
    },
    options
  )
  deferred.sink.appendItem(
    { provider: 'orca', clientMessageId: 'ordinary-notice' },
    { kind: 'status', tone: 'warning', text: 'Something else' },
    options
  )
  await deferred.sink.written?.()

  expect(reported).toHaveLength(1)
  const [first] = reported
  if (!first) {
    throw new Error('no hook block reported')
  }
  const { sessionId, item, readLatestPrompt } = first
  expect(sessionId).toBe('chat')
  expect(item.body).toMatchObject({ hookBlock: { reason: 'Deploys are frozen' } })
  const prompt: AgentJournalRenderItem | null = await readLatestPrompt()
  expect(prompt).not.toBeNull()
  expect(await classifyBlockedInput({ reason: 'Deploys are frozen' }, item, first)).toEqual({
    kind: 'task',
    source: { dispatchId: 'dsp_1', taskId: 'task_1' }
  })
})

// The shape seen on a real dispatcher: the notice was journaled in the middle of a turn, the provider never took it,
// and the block row came many rows later.
const WORKER = testOrcaSessionId('3c1f7a2e-9b4d-4e6a-8f20-6d5b1c9e7a41')
const COORDINATOR = testOrcaSessionId('8d2e4f60-1a3b-4c5d-9e7f-0a1b2c3d4e5f')
const TURN_SCOPE = { kind: 'turn', turnItemId: 'turn-1' } as const

let db: OrchestrationDb
let storeDir: string
let notified: string[]
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  storeDir = mkdtempSync(join(tmpdir(), 'hook-block-store-'))
  notified = []
})
afterEach(() => {
  db.close()
  rmSync(storeDir, { recursive: true, force: true })
})

function dispatcherEscalation(name = 'store') {
  const store = new BoardHookBlockStore(join(storeDir, name))
  const run = createHookBlockEscalation({
    store,
    getDb: () => db,
    notify: (handle) => notified.push(handle),
    sessionName: () => 'worker chat',
    botTarget: async () => null
  })
  return { store, run }
}

/** A notice this feature already wrote for WORKER, so a later delivery of it can be recognised. */
async function writeNotice(): Promise<string> {
  const run = db.runs.createRun({
    objective: 'ship it',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: COORDINATOR
  })
  const task = db.tasks.createTask({ runId: run.id, spec: 'fix the build' })
  const dispatchId = db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: formatOrcaSessionAddress(WORKER),
    creator: { kind: 'session', orcaSessionId: COORDINATOR },
    maxDepth: Number.MAX_SAFE_INTEGER
  }).id
  const { run: escalate } = dispatcherEscalation('notice-store')
  await escalate({
    sessionId: WORKER,
    item: {
      itemId: 'first-block',
      revision: 1,
      sequence: 1,
      observedAt: 1,
      turnScope: { kind: 'thread' },
      body: { kind: 'status', text: 'Blocked by hook: x', hookBlock: { reason: 'x' } }
    },
    readLatestPrompt: async () => null,
    readUndeliveredPrompt: async () => null
  })
  const notice = db.db.prepare(`SELECT id FROM messages WHERE payload LIKE '%hookBlocked%'`).get()
  expect(dispatchId).toBeTruthy()
  return String(notice?.id)
}

it('recognises a notice the provider never took, found rows before a mid-turn block', async () => {
  const noticeId = await writeNotice()
  notified.length = 0
  const { journal, deferred, reported } = await openChat()
  const mail: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: `You have 1 orchestration message (${noticeId})` }],
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address: 'term_worker', terminalHandle: 'term_worker', orcaSessionId: null },
          name: 'ZZTITLEZZ worker'
        }
      ],
      orchestration: {
        message: 'mail-notice',
        mailbox: 'dispatch:ctx_1',
        dispatchId: null,
        messages: [{ messageId: noticeId, runId: 'run_1', from: 'term_worker' }]
      }
    }
  }
  await journal.appendSubmission({
    clientMessageId: 'notice-delivery',
    fence: 1,
    origin: 'host',
    body: mail,
    payloadFingerprint: agentSessionSendBodyFingerprint('chat', mail)
  })
  await journal.resolveDispatch({
    clientMessageId: 'notice-delivery',
    fence: 1,
    state: 'unknown',
    reason: 'delivery unconfirmed'
  })
  const options = { fence: 1, turnScope: TURN_SCOPE }
  for (const [index, text] of ['working', 'waiting on a command'].entries()) {
    deferred.sink.appendItem(
      { provider: 'orca', clientMessageId: `filler-${index}` },
      { kind: 'status', tone: 'info', text },
      options
    )
  }
  deferred.sink.appendItem(
    { provider: 'orca', clientMessageId: 'blocked-notice' },
    {
      kind: 'status',
      tone: 'warning',
      text: 'Blocked by hook: test block',
      hookBlock: { reason: 'test block' }
    },
    options
  )
  await deferred.sink.written?.()

  const [input] = reported
  if (!input) {
    throw new Error('no hook block reported')
  }
  const blocked = await classifyBlockedInput({ reason: 'test block' }, input.item, input)
  expect(blocked).toMatchObject({
    kind: 'mail',
    source: { messageIds: [noticeId], from: ['ZZTITLEZZ worker'] }
  })
  const { store, run } = dispatcherEscalation()
  await run(input)
  expect(notified).toEqual([])
  expect(store.active()).toMatchObject([
    { inputKind: 'mail', notified: null, suppressed: 'notice-blocked' }
  ])
})

it('treats a block whose refused text quoted a notice as notice-blocked even with no delivery row', async () => {
  const { deferred, reported } = await openChat()
  const row = claudeInformationalRowBody({
    level: 'warning',
    prevent_continuation: true,
    content:
      'UserPromptSubmit operation blocked by hook:\ntest block\n\nOriginal prompt: You have 1 orchestration message (msg_hookblock_abc123)'
  })
  if (!row) {
    throw new Error('frame was not turned into a row')
  }
  expect(row).toMatchObject({ hookBlock: { reason: 'test block', noticeCopy: true } })
  expect(JSON.stringify(row)).not.toContain('abc123')
  deferred.sink.appendItem({ provider: 'orca', clientMessageId: 'blocked-copy' }, row, {
    turnScope: TURN_SCOPE
  })
  await deferred.sink.written?.()
  const [input] = reported
  if (!input) {
    throw new Error('no hook block reported')
  }
  const { store, run } = dispatcherEscalation()
  await run(input)
  expect(notified).toEqual([])
  expect(store.active()).toMatchObject([{ inputKind: 'unknown', suppressed: 'notice-blocked' }])
})
