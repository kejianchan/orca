import { describe, expect, it } from 'vitest'
import type { NativeChatMessage, NativeChatToolCallBlock } from '../../native-chat-types'
import { nativeChatTurnFoldRow } from '../../transcript/folding/native-chat-turn-fold'
import {
  nativeChatRunGeneratedScreens,
  nativeChatShownMcpApp
} from './native-chat-generated-screens'

const call = (extra: Partial<NativeChatToolCallBlock>): NativeChatToolCallBlock => ({
  type: 'tool-call',
  name: 'mcp__stitch__edit_screens',
  input: {},
  ...extra
})

const app = (resourceUri: string) => ({ server: 's', tool: 't', resourceUri, itemId: 'i' })

const outlives = (block: NativeChatToolCallBlock): boolean => {
  const message: NativeChatMessage = {
    id: 'm',
    role: 'assistant',
    blocks: [block],
    timestamp: 0,
    source: 'transcript'
  }
  return nativeChatTurnFoldRow(message, 'turn', undefined).outlivesTurn
}

describe('generated screens', () => {
  it('lists each screen once, preferring the copy that has its image', () => {
    const screens = nativeChatRunGeneratedScreens([
      call({ generatedScreens: [{ id: 'a', title: 'A' }] }),
      call({
        generatedScreens: [
          { id: 'b', title: 'B' },
          { id: 'a', title: 'A', imagePath: '/a.png' }
        ]
      })
    ])
    expect(screens).toEqual([
      { id: 'a', title: 'A', imagePath: '/a.png' },
      { id: 'b', title: 'B' }
    ])
  })

  it("keeps screens and other servers' apps out of the turn fold, but not Stitch's app", () => {
    const stitch = app('ui://stitch.googleapis.com/project-viewer')
    const other = app('ui://example/app')
    expect(nativeChatShownMcpApp(call({ mcpApp: stitch }))).toBeUndefined()
    expect(outlives(call({ mcpApp: stitch }))).toBe(false)
    expect(outlives(call({ mcpApp: other }))).toBe(true)
    expect(outlives(call({ generatedScreens: [{ id: 'a', title: 'A' }] }))).toBe(true)
  })
})
