// Stitch reports its new screens on the tool result; their pictures come through the app-server.

import { readStitchGeneratedScreens } from '../../../../shared/native-chat/tools/generated-screens/stitch-generated-screens'
import {
  STITCH_DOWNLOAD_TOOL,
  StitchScreenCapture,
  type StitchScreenRowFields
} from '../../../native-chat/generated-screens/stitch-screen-capture'
import {
  CODEX_MCP_RPC_TIMEOUT_MS,
  type CodexMcpRequest
} from '../session-lifecycle/codex-mcp-server-status'
import { keep } from './codex-mcp-app-cache'

const MAX_KEPT_CAPTURES = 256
// Captures already made or under way, by item: a resumed thread replays items it sent before.
const captures = new Map<string, Promise<StitchScreenRowFields>>()

export class CodexStitchScreens {
  private readonly screens = new StitchScreenCapture()

  /** Null when the call made no screens. */
  capture(args: {
    key: string
    request: CodexMcpRequest
    threadId: string
    server: string
    result: unknown
    hasDownloadTool: () => Promise<boolean>
  }): Promise<StitchScreenRowFields> | null {
    const { key, request, threadId, server } = args
    const kept = captures.get(key)
    if (kept) {
      return kept
    }
    const screens = readStitchGeneratedScreens(args.result)
    if (screens.length === 0) {
      return null
    }
    // Titles only when full, and not remembered: a replay may fetch the pictures later.
    const remember = !this.screens.full
    const capture = this.screens.capture(screens, async (name) => {
      if (!(await args.hasDownloadTool())) {
        throw new Error(`${server} has no ${STITCH_DOWNLOAD_TOOL}.`)
      }
      return request(
        'mcpServer/tool/call',
        { threadId, server, tool: STITCH_DOWNLOAD_TOOL, arguments: { name } },
        { timeoutMs: CODEX_MCP_RPC_TIMEOUT_MS }
      )
    })
    if (remember) {
      keep(captures, key, capture, MAX_KEPT_CAPTURES)
    }
    return capture
  }
}
