import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { claudeProviderHandle } from '../../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalRenderItem
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { createTrackedJournalOpener } from '../../../../native-chat/agent-session-journal/store-lifecycle/journal-host-database-test-support'
import { testEventSinkLogging } from '../../../../native-chat/agent-session-wire/host/testing/structured-agent-session-logger.test-fixture'
import {
  setHookBlockedInputListener,
  type HookBlockedInput
} from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'
import { createDeferredStructuredAgentSessionEventSink } from '../../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { classifyBlockedInput } from './hook-block-input'

const journals = createTrackedJournalOpener()
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  setHookBlockedInputListener(null)
  for (const cleanup of cleanups.splice(0)) {
    await cleanup()
  }
})

it('reports a committed hook block with the delivery it refused, through the real journal sink', async () => {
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
  expect(classifyBlockedInput({ reason: 'Deploys are frozen' }, item, prompt)).toEqual({
    kind: 'task',
    source: { dispatchId: 'dsp_1', taskId: 'task_1' }
  })
})
