import type { NativeChatMcpAppRef } from '../../mcp-apps/native-chat-mcp-app'
import {
  isToolCallBlock,
  type NativeChatBlock,
  type NativeChatToolCallBlock
} from '../../native-chat-types'
import type { NativeChatGeneratedScreen } from '../native-chat-tool-identity'
import { isStitchMcpAppResource } from './stitch-generated-screens'

/** The MCP App a tool call shows. Stitch's is dropped, stored chats included: its screens show instead. */
export function nativeChatShownMcpApp(
  block: NativeChatToolCallBlock
): NativeChatMcpAppRef | undefined {
  return block.mcpApp && !isStitchMcpAppResource(block.mcpApp.resourceUri)
    ? block.mcpApp
    : undefined
}

/** A run's new screens in order, each id once; a copy with an image wins over one without. */
export function nativeChatRunGeneratedScreens(
  blocks: readonly NativeChatBlock[]
): NativeChatGeneratedScreen[] {
  const screens = new Map<string, NativeChatGeneratedScreen>()
  for (const block of blocks) {
    if (!isToolCallBlock(block)) {
      continue
    }
    for (const screen of block.generatedScreens ?? []) {
      const seen = screens.get(screen.id)
      if (!seen || (!seen.imagePath && screen.imagePath)) {
        screens.set(screen.id, screen)
      }
    }
  }
  return Array.from(screens.values())
}
