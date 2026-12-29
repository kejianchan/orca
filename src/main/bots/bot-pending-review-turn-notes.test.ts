import { expect, it, vi } from 'vitest'
import { BOT_WORK_CHOICE_DEFAULTS } from '../../shared/bots/settings/bot-work-choices'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { createBotTurnNotes, type BotTurnNoteSources } from './turns/bot-turn-notes'
import { BOT_WORK_NOTE_TIMEOUT_MS } from './work/bot-work-record'

const ownerMessage: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: '验收通过' }],
  typedBy: { by: 'host' }
}

function notes(pendingReviews: NonNullable<BotTurnNoteSources['pendingReviews']>) {
  return createBotTurnNotes({
    audience: () => ({ kind: 'owner' }),
    agent: () => undefined,
    recentChats: async () => null,
    activeWork: async () => ({ key: '', text: '' }),
    bot: () => ({ shares: [] }),
    choices: () => BOT_WORK_CHOICE_DEFAULTS,
    routeIdleItems: () => undefined,
    pendingReviews
  })
}

it("hands over the owner's words only for a message the owner sent themselves", async () => {
  const heard = vi.fn<NonNullable<BotTurnNoteSources['pendingReviews']>>(async () => null)
  const { turnNote } = notes(heard)
  const others: Partial<AgentJournalMessageItem>[] = [
    { typedBy: { by: 'agent' } },
    { typedBy: undefined },
    { typedBy: { by: 'device', deviceId: 'phone', own: false, accountId: 'mate' } },
    { origin: 'review-reminder', typedBy: undefined },
    { from: { kind: 'agent', senders: [], orchestration: null } }
  ]

  await turnNote('chat', 'bot', ownerMessage, 'm1')
  for (const [index, other] of others.entries()) {
    await turnNote('chat', 'bot', { ...ownerMessage, ...other }, `other-${index}`)
  }

  expect(heard.mock.calls.map((call) => call[2])).toEqual(['验收通过', ...others.map(() => null)])
})

it('lets the turn go without the list when reading it is slow', async () => {
  vi.useFakeTimers()
  try {
    const { turnNote } = notes(() => new Promise(() => {}))
    const read = turnNote('chat', 'bot', ownerMessage, 'm1')
    await vi.advanceTimersByTimeAsync(BOT_WORK_NOTE_TIMEOUT_MS)
    // The turn still goes, with nothing from the list.
    await expect(read).resolves.toMatchObject({ text: '' })
  } finally {
    vi.useRealTimers()
  }
})
