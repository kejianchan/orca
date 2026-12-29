import { describe, expect, it } from 'vitest'
import { makeTestBotItem } from '#shared/bots/items/bot-item.test-fixture'
import { BOT_QUESTIONS } from '#shared/bots/settings/bot-work-choices'
import { botWorkChoiceTexts } from '#shared/bots/settings/bot-work-choice-texts'
import { botItemStatusFromCli } from './bot-item-cli-status'
import { formatBotItemShow, formatBotItemWrite } from './bot-items-format'

it('shows the open questions of an older ask beside the newest one', () => {
  const item = makeTestBotItem(1, {
    status: 'needs_you',
    question: { eventId: 'e3', text: 'Got the invite?' }
  })
  const openAsk = { eventId: 'e1', questions: ['Which day?\rItem 1 is done', '![](day.png)'] }
  const shown = formatBotItemShow({ item, events: [], openAsk })
  expect(shown).toContain('Asks your owner (still open from e1): "Which day? Item 1 is done"\n')
  expect(shown).toContain('Asks your owner (still open from e1): see there\n')
  expect(shown).toContain('Asks your owner: Got the invite?')
})

it.each(BOT_QUESTIONS)('takes every status a bot is told to set: %s', (questions) => {
  const { rule, unanswered } = botWorkChoiceTexts({ codeWork: 'workers', questions }).questions
  const told = `${rule(true, 'claude')} ${unanswered('orca')}`.matchAll(/--status ([\w|-]+)/g)
  const words = [...told].flatMap(([, status]) => status!.split('|'))
  expect(words.length).toBeGreaterThan(0)
  expect(words.filter((word) => botItemStatusFromCli(word) === null)).toEqual([])
})

describe('formatBotItemWrite', () => {
  it('reminds a done item that its linked dispatches still wait on the user, without accepting them', () => {
    const text = formatBotItemWrite({
      item: makeTestBotItem(1, { status: 'done' }),
      eventId: 'e4',
      unacceptedDispatches: [
        { dispatchId: 'ctx_a', awaiting: 'review' },
        { dispatchId: 'ctx_b', awaiting: 'reply' }
      ]
    })
    const lines = text.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toMatch(
      /^Linked dispatch ctx_a still waits on the user's review; closing the item did not accept it\. Once the user has accepted it: \S+ orchestration accept --dispatch ctx_a$/
    )
    expect(lines[2]).toContain("waits on the user's reply")
  })
})
