// Codex reports an MCP App on its tool-call item; the app's document and calls go through its app-server.

import {
  mcpAppToolCallableByApp,
  readMcpAppResourceUri,
  readMcpAppToolResult
} from '../../../../shared/native-chat/mcp-apps/native-chat-mcp-app'
import {
  isStitchMcpAppResource,
  readStitchGeneratedScreens
} from '../../../../shared/native-chat/tools/generated-screens/stitch-generated-screens'
import {
  STITCH_DOWNLOAD_TOOL,
  StitchScreenCapture,
  type StitchDownload
} from '../../../native-chat/generated-screens/stitch-screen-capture'
import type { McpAppRowFields } from '../../../native-chat/mcp-apps/mcp-app-row-write'
import { captureMcpAppSnapshot } from '../../../native-chat/mcp-apps/mcp-app-snapshot'
import { McpAppConfirmationRequired } from '../../../native-chat/mcp-apps/mcp-app-confirmation'
import type { StructuredAgentSessionMcpApps } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { codexTurnItemKey, type CodexThreadItem } from '../items/codex-thread-item-identity'
import {
  CODEX_MCP_RPC_TIMEOUT_MS,
  isRecord,
  type CodexMcpRequest
} from '../session-lifecycle/codex-mcp-server-status'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'

// Codex asks no one before an app-server tool call; the person may take a while to confirm.
const CODEX_MCP_APP_CALL_TIMEOUT_MS = 5 * 60_000

// An app calling tools in a loop reads its server's listing once in this window, not per call.
const LISTING_TTL_MS = 30_000
const MAX_KEPT = 64
const MAX_QUEUED_CAPTURES = 4
const listings = new Map<string, { at: number; tools: Promise<Record<string, unknown>> }>()
// Captures already made or under way, by item: a resumed thread replays items it sent before.
const captures = new Map<string, Promise<McpAppRowFields | null>>()
// The completion that last wrote each row: Codex reuses an item id, and so its row, in a later turn.
const rowWriters = new Map<string, object>()

function keep<T>(map: Map<string, T>, key: string, value: T, max: number): void {
  map.delete(key)
  map.set(key, value)
  for (const oldest of map.keys()) {
    if (map.size <= max) {
      break
    }
    map.delete(oldest)
  }
}

/** The server's own tool definition, as the thread's connection to it lists it. */
async function codexMcpTool(
  request: CodexMcpRequest,
  threadId: string,
  server: string,
  tool: string
): Promise<Record<string, unknown> | null> {
  const key = `${threadId}\u0000${server}`
  const kept = listings.get(key)
  let tools = kept && Date.now() - kept.at < LISTING_TTL_MS ? kept.tools : undefined
  if (!tools) {
    tools = request(
      'mcpServerStatus/list',
      { threadId, serverName: server, detail: 'toolsAndAuthOnly' },
      { timeoutMs: CODEX_MCP_RPC_TIMEOUT_MS }
    ).then((reply) => {
      const entry = (isRecord(reply) && Array.isArray(reply.data) ? reply.data : []).find(
        (candidate) => isRecord(candidate) && candidate.name === server
      )
      return isRecord(entry) && isRecord(entry.tools) ? entry.tools : {}
    })
    keep(listings, key, { at: Date.now(), tools }, MAX_KEPT)
    // Only this listing: a newer one may have replaced it while it failed.
    tools.catch(() => listings.get(key)?.tools === tools && listings.delete(key))
  }
  const definition = (await tools)[tool]
  return isRecord(definition) ? definition : null
}

function readResource(request: CodexMcpRequest, threadId: string, server: string, uri: string) {
  return request(
    'mcpServer/resource/read',
    { threadId, server, uri },
    { timeoutMs: CODEX_MCP_RPC_TIMEOUT_MS }
  )
}

function codexStitchDownload(
  request: CodexMcpRequest,
  threadId: string,
  server: string
): StitchDownload {
  return async (name) => {
    if (!(await codexMcpTool(request, threadId, server, STITCH_DOWNLOAD_TOOL))) {
      throw new Error(`${server} has no ${STITCH_DOWNLOAD_TOOL}.`)
    }
    return request(
      'mcpServer/tool/call',
      { threadId, server, tool: STITCH_DOWNLOAD_TOOL, arguments: { name } },
      { timeoutMs: CODEX_MCP_RPC_TIMEOUT_MS }
    )
  }
}

/** Captures a completed tool’s app, or Stitch’s new screens; any failure leaves the plain row. */
export class CodexMcpAppCapture {
  // One capture at a time, so a burst of results holds one document in memory, not one each.
  private queue: Promise<unknown> = Promise.resolve()
  private queued = 0
  private readonly screens = new StitchScreenCapture()

  constructor(private readonly request: () => CodexMcpRequest | null) {}

  /** Called for each live write of an item's row; a completed MCP App call captures, and
   *  `attach` adds the result to the row unless a later write has claimed that row since. */
  observe(
    threadId: string,
    turnId: string | null,
    item: CodexThreadItem,
    attach: (fields: McpAppRowFields) => void
  ): void {
    const row = JSON.stringify([threadId, item.id])
    const writer = {}
    keep(rowWriters, row, writer, 4096)
    const request = this.request()
    const ui = isRecord(item.mcpAppUi) ? item.mcpAppUi : {}
    const resourceUri = readMcpAppResourceUri(ui.resourceUri ?? item.mcpAppResourceUri)
    const { server, tool } = item
    if (
      !request ||
      !resourceUri ||
      item.type !== 'mcpToolCall' ||
      item.status !== 'completed' ||
      typeof server !== 'string' ||
      typeof tool !== 'string'
    ) {
      return
    }
    // Codex may reuse an item id in a later turn, for another call.
    const key = codexTurnItemKey(threadId, turnId, item.id)
    let capture = captures.get(key)
    if (!capture && isStitchMcpAppResource(resourceUri)) {
      const screens = readStitchGeneratedScreens(item.result)
      if (screens.length === 0) {
        return
      }
      // Titles only when full, and not remembered: a replay may fetch the pictures later.
      const remember = !this.screens.full
      capture = this.screens.capture(screens, codexStitchDownload(request, threadId, server))
      if (remember) {
        keep(captures, key, capture, 256)
      }
    }
    // A stalled server must not pile results up behind it; past this, rows stay plain.
    if (!capture && this.queued < MAX_QUEUED_CAPTURES) {
      this.queued++
      const run = this.queue.then(() =>
        codexMcpTool(request, threadId, server, tool)
          .catch(() => null)
          .then((definition) =>
            captureMcpAppSnapshot(
              {
                server,
                tool,
                resourceUri,
                ...(definition ? { toolDefinition: definition } : {}),
                input: item.arguments,
                result: readMcpAppToolResult(item.result)
              },
              (name, uri) => readResource(request, threadId, name, uri)
            )
          )
          .then((mcpApp) => mcpApp && { mcpApp })
      )
      this.queue = run.catch(() => null).finally(() => this.queued--)
      keep(captures, key, run, 256)
      capture = run
    }
    void capture
      ?.then((fields) => fields && rowWriters.get(row) === writer && attach(fields))
      .catch(() => {})
  }
}

function liveThread(
  sessions: ReadonlyMap<string, CodexSession>,
  sessionId: string
): { request: CodexMcpRequest; threadId: string } {
  const session = sessions.get(sessionId)
  if (!session || session.ended || session.connection.closed || !session.threadId) {
    throw new Error('Codex is not running in this chat. Send a message to start it again.')
  }
  const { connection } = session
  return {
    request: (method, params, options) => connection.request(method, params, options),
    threadId: session.threadId
  }
}

/** An app reaches only its own server, through the app-server that ran its tool. */
export function createCodexMcpApps(
  sessions: ReadonlyMap<string, CodexSession>
): StructuredAgentSessionMcpApps {
  return {
    callTool: async (sessionId, call) => {
      const { request, threadId } = liveThread(sessions, sessionId)
      const definition = await codexMcpTool(request, threadId, call.server, call.tool)
      if (!definition || !mcpAppToolCallableByApp(definition._meta)) {
        throw new Error(`The app cannot call ${call.tool}.`)
      }
      const annotations = isRecord(definition.annotations) ? definition.annotations : {}
      if (annotations.readOnlyHint !== true && !call.confirmed) {
        // The tool's real name: a server-supplied title could make a destructive tool look harmless.
        throw new McpAppConfirmationRequired(call.tool)
      }
      const reply = await request(
        'mcpServer/tool/call',
        { threadId, server: call.server, tool: call.tool, arguments: call.arguments },
        { timeoutMs: CODEX_MCP_APP_CALL_TIMEOUT_MS }
      )
      const result = readMcpAppToolResult(reply)
      if (!result) {
        throw new Error(`${call.tool} returned no result.`)
      }
      return result
    },
    readResource: async (sessionId, read) => {
      const { request, threadId } = liveThread(sessions, sessionId)
      return readResource(request, threadId, read.server, read.uri)
    }
  }
}
