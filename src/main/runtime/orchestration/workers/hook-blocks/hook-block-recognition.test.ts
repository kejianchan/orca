import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { claudeInformationalRowBody } from '../../../../claude/structured/journal/claude-informational-row'
import { unhandledProviderFrameJournalItem } from '../../../../native-chat/agent-session-wire/providers/unhandled-provider-frame'

// Real frames from `claude -p --output-format stream-json` 2.1.326 and the Codex hook/completed notification.

function claudeFixtureFrame(index: number): Record<string, unknown> {
  const lines = readFileSync(
    join(__dirname, '../../../../claude/__fixtures__/claude-hook-outcomes.jsonl'),
    'utf8'
  )
    .trim()
    .split('\n')
  return JSON.parse(lines[index]!).frame
}

it('marks Claude blocked prompts with the hook reason and keeps the row text', () => {
  const row = claudeInformationalRowBody(claudeFixtureFrame(0))
  expect(row).toMatchObject({
    text: 'Blocked by hook: Deploys are frozen',
    hookBlock: { reason: 'Deploys are frozen' }
  })
  expect(JSON.stringify(row)).not.toContain('BLOCKME')
})

it('marks every spelling Orca reads as blocked, and older sentence-only frames too', () => {
  for (const kind of ['dropped_by_hook', 'not_passed_on']) {
    const frame = {
      ...claudeFixtureFrame(0),
      prompt_submit_outcome: { kind, reason: 'No deploys' }
    }
    expect(claudeInformationalRowBody(frame)).toMatchObject({ hookBlock: { reason: 'No deploys' } })
  }
  const { prompt_submit_outcome: _outcome, ...older } = claudeFixtureFrame(0)
  expect(claudeInformationalRowBody(older)).toMatchObject({
    hookBlock: { reason: 'Deploys are frozen' }
  })
})

it('names a blocked task notification by its task id without keeping its text', () => {
  const frame = {
    ...claudeFixtureFrame(0),
    content:
      'UserPromptSubmit operation blocked by hook:\nDeploys are frozen\n\nOriginal prompt: <task-notification>\n<task-id>bq1x2y3z</task-id>\n<summary>secret output</summary>\n</task-notification>'
  }
  const row = claudeInformationalRowBody(frame)
  expect(row).toMatchObject({ hookBlock: { taskNotification: { taskId: 'bq1x2y3z' } } })
  expect(JSON.stringify(row)).not.toContain('secret output')
})

it('flags a block whose refused prompt quoted Orca own notice, without keeping the prompt', () => {
  for (const original of ['msg_hookblock_abc', 'Input blocked by hook: worker chat']) {
    const frame = {
      ...claudeFixtureFrame(0),
      content: `UserPromptSubmit operation blocked by hook:\nDeploys are frozen\n\nOriginal prompt: ${original} secret`
    }
    const row = claudeInformationalRowBody(frame)
    expect(row).toMatchObject({ hookBlock: { noticeCopy: true } })
    expect(JSON.stringify(row)).not.toContain('secret')
  }
})

it('does not mark a Stop hook that stopped the turn', () => {
  const frame = {
    ...claudeFixtureFrame(0),
    prompt_submit_outcome: { kind: 'stopped_by_hook', reason: 'enough' }
  }
  expect(claudeInformationalRowBody(frame)?.hookBlock).toBeUndefined()
})

it('marks a Codex prompt the hook blocked, not one it only stopped', () => {
  const run = (status: string) => ({
    run: {
      eventName: 'userPromptSubmit',
      status,
      entries: [{ kind: 'feedback', text: 'Deploys are frozen' }]
    }
  })
  const blocked = unhandledProviderFrameJournalItem(
    'codex',
    'notification:hook/completed',
    run('blocked')
  )
  expect(blocked?.body).toMatchObject({
    text: 'Blocked by hook: Deploys are frozen',
    hookBlock: { reason: 'Deploys are frozen' }
  })
  const stopped = unhandledProviderFrameJournalItem(
    'codex',
    'notification:hook/completed',
    run('stopped')
  )
  expect(stopped?.body).not.toHaveProperty('hookBlock')
})
