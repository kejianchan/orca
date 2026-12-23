// Tool-returned pixels live once in the attachment store; the journal and wire carry only their paths.

import {
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES,
  base64DecodedByteLength
} from '../../../shared/agent-session/agent-session-attachments'
import { storeToolImage } from '../../native-chat/agent-session-attachments/store-tool-image'
import type { ToolCallContent } from '../generated/acp-protocol.generated'

/** Store paths of the images a content snapshot holds; the store dedupes re-sent bytes. */
export function acpToolImagePaths(content: readonly ToolCallContent[]): string[] {
  const paths: string[] = []
  let images = 0
  let total = 0
  for (const part of content) {
    if (part.type !== 'content' || part.content.type !== 'image') {
      continue
    }
    const { data, mimeType } = part.content
    total += base64DecodedByteLength(data)
    if (
      ++images > AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT ||
      total > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
    ) {
      break
    }
    const path = storeToolImage(mimeType, data)
    if (path) {
      paths.push(path)
    }
  }
  return paths
}
