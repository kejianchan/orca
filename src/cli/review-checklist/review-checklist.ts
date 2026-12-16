// `orca review-checklist`: reads the files here (the CLI's host may not be Orca's), asks the host to do the rest.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, resolve } from 'node:path'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { parseReviewChecklist } from '../../shared/session-relations/review-checklist'
import { expandTildeSelector } from '../../shared/session-relations/review-checklist-home-path'
import type {
  ReviewImportResult,
  ReviewListResult,
  ReviewProgressResult,
  ReviewShowResult,
  ReviewSubmitResult
} from '../../shared/session-relations/review-checklist-results'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeWorktreeListResult } from '../../shared/worktree/catalog/runtime-worktree-contracts'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import { decodeInputText, readStdin } from '../arguments/flag-or-stdin-payload'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  normalizeWorktreeSelectorForCaller,
  resolveCurrentWorktreeSelector
} from '../workspace-selection/workspace-selector'
import { botOfChecklistPath, findBotChecklistFiles, tildeForm } from './review-checklist-files'
import {
  formatReviewImport,
  formatReviewList,
  formatReviewProgress,
  formatReviewSubmit
} from './review-checklist-format'

type Context = Pick<HandlerContext, 'flags' | 'client' | 'cwd'>
type ImportFile = {
  text: string
  sourcePath: string
  workspace?: string
  reviewerBotId?: string
  reviewerBotName?: string
}

/** A `~` in the selector stands for this machine's home directory, which keeps user names out of messages. */
const tildeExpanded = (selector: string | undefined): string | undefined =>
  selector === undefined ? undefined : expandTildeSelector(selector, homedir())

/** `--workspace`, else the workspace holding the current directory. */
async function workspaceSelector({ flags, cwd, client }: Context): Promise<string> {
  const explicit = tildeExpanded(getOptionalStringFlag(flags, 'workspace'))
  return !explicit || explicit === 'active' || explicit === 'current'
    ? resolveCurrentWorktreeSelector(cwd, client)
    : normalizeWorktreeSelectorForCaller(explicit, cwd, client)
}

async function readTextFile(path: string, cwd: string): Promise<string> {
  if (path === '-') {
    return readStdin('review')
  }
  const bytes = await readFile(resolveCallerFilePath(path, cwd)).catch(() => {
    throw new RuntimeClientError('invalid_argument', `读不了 ${path}，请确认路径存在。`)
  })
  return decodeInputText(bytes, path)
}

async function readReviewJson(path: string, cwd: string): Promise<Record<string, unknown>> {
  let value: unknown
  try {
    value = JSON.parse(await readTextFile(path, cwd))
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error
    }
    throw new RuntimeClientError(
      'invalid_argument',
      `${path === '-' ? '标准输入' : path} 不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RuntimeClientError('invalid_argument', '审查 JSON 的最外层必须是一个对象 { … }。')
  }
  return value as Record<string, unknown>
}

function requireState(flags: Map<string, string | boolean>): 'working' | 'done' {
  const state = getRequiredStringFlag(flags, 'state')
  if (state !== 'working' && state !== 'done') {
    throw new RuntimeClientError(
      'invalid_argument',
      `--state 只能是 working（处理中）或 done（已处理），收到的是「${state}」。`
    )
  }
  return state
}

/** The one workspace a file name (`<name>-TODO.md`) stands for, as a selector; null when none or several do. */
async function workspaceOfFileName(
  name: string,
  client: HandlerContext['client']
): Promise<string | null> {
  const { result } = await client.call<RuntimeWorktreeListResult>('worktree.list', {})
  const matches = result.worktrees.filter(
    (worktree) => worktree.displayName === name || basename(worktree.git.path) === name
  )
  return matches.length === 1 ? `id:${matches[0].id}` : null
}

async function importFiles(
  ctx: HandlerContext
): Promise<RuntimeRpcSuccess<ReviewImportResult> | null> {
  const { flags, client, cwd } = ctx
  const given = getRepeatedStringFlag(flags, 'path')
  const paths = given.length
    ? given.map((path) => resolveCallerFilePath(path, cwd))
    : await findBotChecklistFiles()
  const explicit = tildeExpanded(getOptionalStringFlag(flags, 'workspace'))
  const forced = explicit ? await normalizeWorktreeSelectorForCaller(explicit, cwd, client) : null
  const files: ImportFile[] = []
  for (const path of paths) {
    const text = await readTextFile(path, cwd)
    const parsed = parseReviewChecklist(text, path)
    const reviewer = await botOfChecklistPath(resolve(path))
    files.push({
      text,
      sourcePath: tildeForm(resolve(path)),
      ...(parsed.workspace
        ? {}
        : {
            workspace:
              forced ?? (await workspaceOfFileName(parsed.workspaceName, client)) ?? undefined
          }),
      reviewerBotId: reviewer?.id,
      reviewerBotName: reviewer?.name
    })
  }
  if (files.length === 0) {
    return null
  }
  return client.call<ReviewImportResult>('reviewChecklist.import', {
    files,
    dryRun: flags.get('dry-run') === true
  })
}

export const REVIEW_CHECKLIST_HANDLERS: Record<string, CommandHandler> = {
  'review-checklist submit': async (ctx) => {
    const { flags, client, cwd, json } = ctx
    const review = await readReviewJson(getRequiredStringFlag(flags, 'file'), cwd)
    // A workspace the JSON names (the board's key) needs no selector.
    const response = await client.call<ReviewSubmitResult>('reviewChecklist.submit', {
      review,
      workspace:
        typeof review.workspace === 'string' && review.workspace
          ? undefined
          : await workspaceSelector(ctx),
      callerSessionId: readInjectedAgentSessionId(),
      dryRun: flags.get('dry-run') === true,
      dropMissing: flags.get('drop-missing') === true
    })
    printResult(response, json, formatReviewSubmit)
  },
  'review-checklist list': async (ctx) => {
    const { flags, client, json } = ctx
    const status = getOptionalStringFlag(flags, 'status') ?? 'open'
    if (status !== 'open' && status !== 'all') {
      throw new RuntimeClientError(
        'invalid_argument',
        `--status 只能是 open 或 all，收到的是「${status}」。`
      )
    }
    const response = await client.call<ReviewListResult>('reviewChecklist.list', {
      workspace: flags.has('workspace') ? await workspaceSelector(ctx) : undefined,
      project: getOptionalStringFlag(flags, 'project'),
      status
    })
    printResult(response, json, formatReviewList)
  },
  'review-checklist show': async (ctx) => {
    const { flags, client, json } = ctx
    const format = getOptionalStringFlag(flags, 'format') ?? 'md'
    if (format !== 'md' && format !== 'json') {
      throw new RuntimeClientError(
        'invalid_argument',
        `--format 只能是 md 或 json，收到的是「${format}」。`
      )
    }
    const response = await client.call<ReviewShowResult>('reviewChecklist.show', {
      workspace: await workspaceSelector(ctx),
      revision: getOptionalPositiveIntegerFlag(flags, 'rev'),
      format
    })
    printResult(response, json, (shown) =>
      format === 'md' ? (shown.markdown ?? '').trimEnd() : JSON.stringify(shown, null, 2)
    )
  },
  'review-checklist progress': async (ctx) => {
    const { flags, client, json } = ctx
    const ids = getRepeatedStringFlag(flags, 'ids')
    if (ids.length === 0) {
      throw new RuntimeClientError(
        'invalid_argument',
        '请列出要报告的条目编号，例如：orca review-checklist progress R-0012 R-0013 --state done'
      )
    }
    const response = await client.call<ReviewProgressResult>('reviewChecklist.progress', {
      workspace: await workspaceSelector(ctx),
      ids,
      state: requireState(flags),
      item: getOptionalPositiveIntegerFlag(flags, 'item'),
      note: getOptionalStringFlag(flags, 'note'),
      callerSessionId: readInjectedAgentSessionId()
    })
    printResult(response, json, formatReviewProgress)
  },
  'review-checklist import': async (ctx) => {
    const response = await importFiles(ctx)
    if (!response) {
      console.log(
        ctx.json ? JSON.stringify({ result: { files: [] } }) : '没有找到可导入的清单文件。'
      )
      return
    }
    printResult(response, ctx.json, formatReviewImport)
  }
}
