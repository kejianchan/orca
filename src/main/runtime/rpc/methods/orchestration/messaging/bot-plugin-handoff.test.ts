import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { formatMessageBanner } from '../../../../orchestration/mailbox/formatting/message-formatting'
import { makeTestBot } from '../../../../../bots/core/bot.test-fixture'
import { BotPluginHandoff } from '../../../../../../shared/rpc-contract/bots-plugin-handoff-params'
import { offersReplyHint } from '../../../../../../shared/orchestration/mailbox/background-wake-sender'
import { BOT_PLUGIN_HANDOFF_METHOD } from '../../bots-plugin-handoff'
import type * as RecipientRouting from './recipient-routing'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import { DOCS_REQUEST, setupBotMail } from './bot-recipient.test-fixture'
import { botRequestRecord } from './bot-request-record'
import { tellSender } from './bot-request-sender-notice'

vi.mock(
  '../../../../../bots/chats/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/chats/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/chats/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/chats/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('./recipient-routing', async (original) =>
  (await import('./bot-recipient.test-fixture')).recipientRoutingMock(
    await original<typeof RecipientRouting>()
  )
)

const harness = createOrchestrationRpcHarness()
let mail: ReturnType<typeof setupBotMail>
const PLUGIN_FROM = 'plugin:local.task-manager'

beforeEach(() => {
  mail = setupBotMail(harness)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  harness.cleanup()
})

function handoff(params: Record<string, unknown>, plugin: boolean = true) {
  return BOT_PLUGIN_HANDOFF_METHOD.handler(BotPluginHandoff.parse(params), {
    runtime: mail.runtime,
    ...(plugin
      ? { plugin: { key: 'local.task-manager', name: 'Task Manager', assertActive: () => {} } }
      : {})
  })
}

function messageCount(): number {
  const row: unknown = mail.db.db.prepare('SELECT COUNT(*) AS n FROM messages').get()
  return typeof row === 'object' && row !== null && 'n' in row && typeof row.n === 'number'
    ? row.n
    : -1
}

const job = { bot: 'docs', subject: 'Task 7: update the guide', body: 'Please update the guide.' }

it('opens a new chat on the bot with a handoff from the plugin', async () => {
  const result = await handoff(job)
  expect(result).toEqual({ sent: true, chatId: DOCS_REQUEST, messageId: expect.any(String) })
  const stored = mail.db.inbox.getMessageById(result.sent ? result.messageId : '')!
  expect(stored.from_handle).toBe(PLUGIN_FROM)
  expect(stored.to_handle).toBe(`orca_session_id:${DOCS_REQUEST}`)
  expect(stored.type).toBe('handoff')
  expect(stored.subject).toBe(job.subject)
  const record = botRequestRecord(mail.db, stored.id)!
  expect(record.fromPluginName).toBe('Task Manager')
  expect(record.fromBotId).toBeNull()
  // The bot reads which plugin sent it and that nothing answers it by mail.
  expect(stored.payload).toContain('plugin \\"Task Manager\\" (local.task-manager)')
  expect(stored.payload).toContain('does not receive replies')
  const banner = formatMessageBanner(stored, { senderRecords: mail.db })
  expect(banner).not.toMatch(/\[Reply:|orchestration reply --id/)
  expect(offersReplyHint(PLUGIN_FROM, 'handoff')).toBe(false)
})

it('answers a missing bot, a paused bot and bots turned off as distinct refusals', async () => {
  await expect(handoff({ ...job, bot: 'nobody' })).resolves.toMatchObject({
    sent: false,
    reason: 'bot-not-found'
  })
  mail.bots[1] = makeTestBot({ ...mail.bots[1], paused: true })
  await expect(handoff(job)).resolves.toMatchObject({ sent: false, reason: 'bot-paused' })
  vi.mocked(mail.runtime.parts.bots.records.enabled).mockReturnValue(false)
  await expect(handoff(job)).resolves.toMatchObject({ sent: false, reason: 'bots-disabled' })
  expect(messageCount()).toBe(0)
})

it('refuses a call that does not come from a plugin host', async () => {
  await expect(handoff(job, false)).rejects.toMatchObject({ code: 'forbidden' })
})

it('refuses a `from` or any other forged field in the params', () => {
  expect(BotPluginHandoff.safeParse({ ...job, from: PLUGIN_FROM }).success).toBe(false)
  expect(BotPluginHandoff.safeParse({ ...job, type: 'status' }).success).toBe(false)
})

it('refuses a terminal or CLI caller that declares a plugin sender', async () => {
  const send = (from: string) =>
    harness.call(
      'orchestration.send',
      { from, to: 'bot:Docs', chat: 'new', type: 'handoff', subject: 's', body: 'b' },
      { runtime: mail.runtime }
    )
  await expect(send(PLUGIN_FROM)).rejects.toMatchObject({ code: 'forbidden' })
  await expect(send('Plugin:local.other')).rejects.toMatchObject({ code: 'forbidden' })
})

it('refuses the bot replying to the plugin with a clear reason, and stores nothing', async () => {
  const result = await handoff(job)
  const id = result.sent ? result.messageId : ''
  const before = messageCount()
  await expect(mail.reply(DOCS_REQUEST, { id, body: 'Done' })).rejects.toMatchObject({
    code: 'plugin_no_reply',
    message: expect.stringContaining('does not receive replies')
  })
  const after = messageCount()
  expect(after).toBe(before)
})

it('tells a plugin sender nothing when the request ends without an answer', async () => {
  const result = await handoff(job)
  const request = mail.db.inbox.getMessageById(result.sent ? result.messageId : '')!
  const before = messageCount()
  expect(tellSender(mail.runtime, mail.db, request, 'unanswered', 'ended')).toBe(true)
  const after = messageCount()
  expect(after).toBe(before)
})
