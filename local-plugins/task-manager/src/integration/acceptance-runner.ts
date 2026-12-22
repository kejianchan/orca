// 读 Runner 配置（主人维护，只读）、打开验收终端、读取结果目录。
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  buildRunnerCommand,
  checkAcceptance,
  matchResult,
  parseRunnerConfig,
  type ResultFile,
  type RunnerConfig
} from '../domain/acceptance'
import type { AcceptanceRef, AcceptanceResult } from '../domain/task-model'
import { isRecord } from '../type-guards'
import type { RunOrca } from './orca-cli'

export const QA_DIR_ENV = 'ORCA_TASK_MANAGER_QA_DIR'
export const EVIDENCE_DIR_ENV = 'ORCA_TASK_MANAGER_EVIDENCE_DIR'

export type AcceptanceFailureCode =
  | 'unsupported'
  | 'no_acceptance'
  | 'runner_config'
  | 'terminal_failed'

export class AcceptanceError extends Error {
  constructor(
    readonly code: AcceptanceFailureCode,
    message: string
  ) {
    super(message)
    this.name = 'AcceptanceError'
  }
}

const configError = (reason: string): AcceptanceError =>
  new AcceptanceError('runner_config', `缺少验收 Runner 配置（~/.qa/runner.json）：${reason}`)

async function loadConfig(): Promise<RunnerConfig> {
  const dir = process.env[QA_DIR_ENV] || join(homedir(), '.qa')
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(join(dir, 'runner.json'), 'utf8'))
  } catch (error) {
    throw configError(error instanceof SyntaxError ? '不是合法 JSON' : '文件不存在或读不了')
  }
  const parsed = parseRunnerConfig(raw)
  if (!parsed.ok) {
    throw configError(parsed.reason)
  }
  return parsed.config
}

export async function openAcceptanceTerminal(options: {
  acceptance: AcceptanceRef
  key: string
  runOrca: RunOrca
  platform?: string
}): Promise<{ confirmPrefix: string }> {
  const { acceptance, key, runOrca } = options
  if ((options.platform ?? process.platform) === 'win32') {
    throw new AcceptanceError('unsupported', '暂不支持在 Windows 上从面板运行验收')
  }
  const ref = checkAcceptance(acceptance)
  if (!ref) {
    throw new AcceptanceError('no_acceptance', '登记的验收用例格式不合法，请让 Bot 重新登记')
  }
  const config = await loadConfig()
  const repo = Object.hasOwn(config.qaRepos, ref.repo) ? config.qaRepos[ref.repo] : undefined
  if (!repo) {
    throw configError(`QA 仓库 ${ref.repo} 不在 qaRepos 里`)
  }
  const failed = (reason: string): AcceptanceError =>
    new AcceptanceError('terminal_failed', `打开验收终端失败：${reason}`)
  let answer: unknown
  try {
    answer = JSON.parse(
      await runOrca([
        'terminal',
        'create',
        '--worktree',
        config.worktree,
        '--title',
        `验收 ${key}`,
        '--command',
        buildRunnerCommand(config, acceptance, repo),
        '--focus',
        '--json'
      ])
    )
  } catch (error) {
    throw failed(error instanceof Error ? error.message : String(error))
  }
  if (isRecord(answer) && answer.ok === false) {
    const message = isRecord(answer.error) ? answer.error.message : undefined
    throw failed(typeof message === 'string' ? message : 'orca 返回失败')
  }
  return { confirmPrefix: ref.sha.slice(0, 12) }
}

async function readResultFiles(root: string, local: boolean): Promise<ResultFile[]> {
  const runs = await readdir(root).catch(() => [])
  const files = await Promise.all(
    runs.map(async (run): Promise<ResultFile | null> => {
      const dir = join(root, run)
      try {
        return { json: JSON.parse(await readFile(join(dir, 'result.json'), 'utf8')), local, dir }
      } catch {
        return null
      }
    })
  )
  return files.filter((file): file is ResultFile => file !== null)
}

export async function readAcceptanceResult(
  acceptance: AcceptanceRef
): Promise<AcceptanceResult | undefined> {
  // 用例名会拼进路径：格式不合格的登记不读。
  const ref = checkAcceptance(acceptance)
  if (!ref) {
    return undefined
  }
  const root = process.env[EVIDENCE_DIR_ENV] || join(homedir(), 'qa-evidence')
  const files = await Promise.all([
    readResultFiles(join(root, ref.caseName), false),
    readResultFiles(join(root, '_local', ref.caseName), true)
  ])
  return matchResult(acceptance, files.flat())
}
