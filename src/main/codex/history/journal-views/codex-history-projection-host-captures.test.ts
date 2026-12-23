import { expect, it } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalToolCallItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { projectCodexHistoryItem } from './codex-history-projection'

it('keeps a call’s fetched screens and pictures when its history is projected again', () => {
  const captured = {
    generatedScreens: [{ id: 'a', title: 'A', imagePath: '/store/a.png' }],
    outputImagePaths: ['/store/a.png']
  }
  const body: AgentJournalToolCallItem = {
    kind: 'tool-call',
    name: 'mcp__stitch__generate_screen_from_text',
    input: {},
    state: 'completed',
    ...captured
  }
  const saved: AgentJournalRenderItem = {
    itemId: 'row',
    revision: 1,
    sequence: 1,
    observedAt: 1,
    turnScope: { kind: 'thread' },
    body
  }

  const projected = projectCodexHistoryItem(
    {
      type: 'mcpToolCall',
      id: 'call',
      server: 'stitch',
      tool: 'generate_screen_from_text',
      status: 'completed',
      arguments: {},
      result: { content: [] }
    },
    saved
  )

  expect(projected).toMatchObject(captured)
})
