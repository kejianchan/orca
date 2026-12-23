import { expect, it } from 'vitest'
import { AgentJournalItemBodySchema } from '../../../shared/agent-session/journal/agent-session-journal-schemas'
import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { resolveJournalGuardedItem } from '../agent-session-journal/writing/journal-timeline-resolution'
import { StitchScreenCapture } from './stitch-screen-capture'

const screens = [{ id: 'a', title: 'A', screenshotName: 'projects/1/files/a' }]

it('keeps every title while the server stalls, without queueing calls without bound', async () => {
  const capture = new StitchScreenCapture()
  const stalled = (): Promise<unknown> => new Promise(() => {})
  while (!capture.full) {
    void capture.capture(screens, stalled)
  }

  await expect(capture.capture(screens, stalled)).resolves.toEqual({
    generatedScreens: [{ id: 'a', title: 'A' }]
  })
})

it('keeps a row’s screens through the schema and a repeat of the same row', () => {
  const identity = { provider: 'claude', sessionId: 's', uuid: 'u' } as const
  const call: AgentJournalToolCallItem = {
    kind: 'tool-call',
    name: 'mcp__stitch__generate_screen_from_text',
    input: {},
    state: 'completed'
  }
  const generatedScreens = [
    {
      id: 'a',
      title: 'A',
      width: 780,
      height: 1768,
      imagePath: '/p.png',
      projectUrl: 'https://x/1'
    }
  ]
  const saved: AgentJournalToolCallItem = { ...call, state: 'running', generatedScreens }
  expect(AgentJournalItemBodySchema.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved)

  const held = { itemId: 'i', revision: 1, sequence: 1, observedAt: 0, body: saved }
  const result = resolveJournalGuardedItem(
    {
      item: () => held,
      itemBody: () => saved
    },
    { kind: 'guarded-item', identity, body: call, change: 'close', keepsSavedCall: true },
    { kind: 'thread' }
  )

  expect(result).toMatchObject({ item: { body: { state: 'completed', generatedScreens } } })
})
