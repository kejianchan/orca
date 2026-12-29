// The runtime side of review checklist dispatch on the Orchestration Board: which bot items link a checklist, and
// handing entries to a bot or a new agent. A bot gets the message the way the owner would send it by hand — a new
// chat on the bot (or its Home Chat) with the message as the owner's turn — so no other session's orchestration
// identity is borrowed. A worker is a new agent chat in the workspace, started through this app's own CLI.
import { randomUUID } from 'node:crypto'
import { runProcess } from '@orca/process-host'
import { homedir } from 'node:os'
import { delimiter, dirname } from 'node:path'
import { readInheritedPath } from '../pty/host-env/path'
import { resolvePathEnvKey } from '../pty/environment/windows-path-segment-merge'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OWNER_ACTS_FOR } from '../../shared/bots/access/bot-acts-for'
import type { ReviewLinkedItem, ReviewLinkedItemsReader } from './review-checklist-scan'
import { reviewWorkspaceDirOf, type ReviewWorkspaceDirs } from './review-checklist-repo-derive'

export type ReviewChecklistRuntime = {
  readLinkedItems: ReviewLinkedItemsReader
  /** The folder of a workspace, where its repositories sit; null when unknown. */
  workspaceDirOf: ReviewWorkspaceDirs
  /** Sends one message to a bot as its owner; resolves with the chat it went to. */
  deliverToBot: (args: {
    botId: string
    chat: 'new' | 'home'
    subject: string
    text: string
    /** The id a new chat starts under, so the board knows the chat before it answers. */
    sessionId?: string
  }) => Promise<{ sessionId: string | null }>
  /** Starts an agent chat in the workspace with the message as its first prompt. */
  launchWorker: (args: {
    workspaceId: string
    agent: string
    text: string
  }) => Promise<{ sessionId: string | null }>
}

let source: ReviewChecklistRuntime | null = null

/** Set once at startup, as the board's other runtime reads are. */
export function setReviewChecklistRuntime(next: ReviewChecklistRuntime | null): void {
  source = next
}

export function getReviewChecklistRuntime(): ReviewChecklistRuntime | null {
  return source
}

const MAX_EVENTS_PER_ITEM = 500
const CLI_TIMEOUT_MS = 120_000

function commentText(data: Record<string, unknown>): string | null {
  return typeof data.text === 'string' ? data.text : null
}

/** Runs this app's own CLI, as the app's chat children reach it; rejects with its error output. */
async function runAppCli(
  launcher: string,
  env: Record<string, string>,
  args: readonly string[]
): Promise<string> {
  const result = await runProcess({
    program: launcher,
    args,
    env,
    cwd: homedir(),
    timeoutMs: CLI_TIMEOUT_MS,
    maxOutputBytes: 4 * 1024 * 1024
  })
  if (result.timedOut || result.code !== 0) {
    const detail = `${result.stderr}${result.stdout}`.trim()
    const reason = result.timedOut
      ? `the app CLI timed out after ${CLI_TIMEOUT_MS}ms`
      : `the app CLI exited with code ${result.code}`
    throw new Error(detail || reason)
  }
  return result.stdout
}

/** The child reaches this app's CLI as its terminals do: the launcher's folder leads PATH and the CLI's own variables name it. */
function prependCliDirToChildEnv(
  env: Record<string, string>,
  launcher: string,
  userDataPath: string
): void {
  const binDir = dirname(launcher)
  const inheritedEntries = readInheritedPath(env)
    .split(delimiter)
    .filter((entry) => entry.length > 0 && entry !== binDir)
  env[resolvePathEnvKey(env, process.platform)] = [binDir, ...inheritedEntries].join(delimiter)
  if (process.platform !== 'win32') {
    env.ORCA_CLI_BIN_DIR = binDir
  }
  env.ORCA_USER_DATA_PATH = userDataPath
  env.ORCA_CLI_COMMAND = launcher
}

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

function sessionIdOfLaunch(stdout: string): string | null {
  try {
    const result = fieldOf(JSON.parse(stdout), 'result')
    const sessionId =
      fieldOf(result, 'sessionId') ?? fieldOf(fieldOf(result, 'outcome'), 'sessionId')
    return typeof sessionId === 'string' ? sessionId : null
  } catch {
    return null
  }
}

export function runtimeReviewChecklistSource(
  runtime: OrcaRuntimeService,
  cli: { userDataPath: string; isPackaged: boolean }
): ReviewChecklistRuntime {
  return {
    workspaceDirOf: (key) => reviewWorkspaceDirOf(key, runtime.listVisibleFolderWorkspaces()),
    readLinkedItems: async (pathsByChecklist) => {
      const out = new Map<string, ReviewLinkedItem[]>()
      const store = await runtime.parts.bots.botItems.existingStore(false)
      if (!store) {
        return out
      }
      const checklistOfRef = new Map<string, string>()
      for (const [checklist, refs] of pathsByChecklist) {
        for (const ref of refs) {
          checklistOfRef.set(ref, checklist)
        }
      }
      const links = await store.linksTo('file', [...checklistOfRef.keys()])
      const itemsByUid = new Map<string, ReviewLinkedItem | null>()
      for (const link of links) {
        const checklist = checklistOfRef.get(link.ref)
        if (!checklist) {
          continue
        }
        if (!itemsByUid.has(link.itemUid)) {
          const record = await store.get(link.itemUid)
          if (!record) {
            itemsByUid.set(link.itemUid, null)
          } else {
            const events = await store.events(link.itemUid, 0, MAX_EVENTS_PER_ITEM)
            const texts = events
              .filter((event) => event.kind === 'commented')
              .flatMap((event) => commentText(event.data) ?? [])
            itemsByUid.set(link.itemUid, {
              number: record.number,
              title: record.title,
              status: record.status,
              texts: record.closeNote ? [...texts, record.closeNote] : texts
            })
          }
        }
        const item = itemsByUid.get(link.itemUid)
        if (item) {
          const list = out.get(checklist) ?? []
          if (!list.includes(item)) {
            list.push(item)
          }
          out.set(checklist, list)
        }
      }
      return out
    },
    deliverToBot: async ({ botId, chat, subject, text, sessionId: chosenId }) => {
      runtime.parts.bots.records.assertEnabled()
      const bot = runtime.parts.bots.records.list().find((entry) => entry.id === botId)
      if (!bot) {
        throw new Error('bot_not_found')
      }
      const { runtimeBotChats, startBotSession } = await import('../bots/chats/bot-chat-session')
      if (chat === 'home') {
        const delivered = await runtimeBotChats(runtime).sendToChat(botId, 'owner', text)
        if (delivered.outcome.kind === 'refused') {
          throw new Error(delivered.outcome.refusal.message ?? delivered.outcome.refusal.code)
        }
        return { sessionId: delivered.sessionId }
      }
      const sessionId = await startBotSession(runtime, bot, {
        ...(chosenId ? { sessionId: chosenId } : {}),
        actsFor: { actsFor: [...OWNER_ACTS_FOR] },
        message: { text, clientMessageId: randomUUID() },
        userConversationName: subject
      })
      return { sessionId }
    },
    launchWorker: async ({ workspaceId, agent, text }) => {
      const { thisAppOrcaCliLauncher } = await import('../cli/launchers/this-app-orca-cli-launcher')
      const env: Record<string, string> = {}
      for (const [key, value] of Object.entries(process.env)) {
        if (typeof value === 'string' && !key.startsWith('ORCA_')) {
          env[key] = value
        }
      }
      const launcher = thisAppOrcaCliLauncher(cli.userDataPath)
      if (!launcher) {
        throw new Error("This app's CLI could not be found.")
      }
      prependCliDirToChildEnv(env, launcher, cli.userDataPath)
      const stdout = await runAppCli(launcher, env, [
        'agent',
        'launch',
        '--agent',
        agent,
        '--worktree',
        `id:${workspaceId}`,
        '--prompt',
        text,
        '--json'
      ])
      return { sessionId: sessionIdOfLaunch(stdout) }
    }
  }
}

/** The board's review checklist reads and dispatch reach this runtime from startup on. */
export function installReviewChecklistRuntime(
  runtime: OrcaRuntimeService,
  paths: { userData: string; isPackaged: boolean }
): void {
  setReviewChecklistRuntime(
    runtimeReviewChecklistSource(runtime, {
      userDataPath: paths.userData,
      isPackaged: paths.isPackaged
    })
  )
}
