// 调用 orca 命令行：读 Bot 列表、会话，发验收通过通知和打回修复
// （`orchestration send` 显式带 --from，不靠终端身份）。指派要新开会话，走宿主方法，见 orca-host-handoff.ts。
// 所有对外调用都经 RunOrca（可注入）：测试用替身，绝不真的执行 orca。
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { BotInfo } from '../protocol'
import { isRecord } from '../type-guards'

/** 执行 orca 命令行，返回 stdout；失败抛带中文说明的 Error。 */
export type RunOrca = (args: string[]) => Promise<string>

export class OrcaCliError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OrcaCliError'
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * 定位 orca 命令行。worker 的环境变量被收窄（只放行 PATH/HOME 等），GUI 启动时 PATH 里可能没有 orca，
 * 所以依次尝试：
 *   1. 宿主可执行文件同级的 App 包内 CLI（worker 是 Orca 的子进程：<App>/Contents/MacOS/Orca -> <App>/Contents/Resources/bin/orca）；
 *   2. PATH 中的 orca；
 *   3. 常见安装位置。
 */
export async function locateOrcaCli(
  deps: {
    env?: Record<string, string | undefined>
    execPath?: string
    platform?: string
    home?: string
    exists?: (path: string) => Promise<boolean>
  } = {}
): Promise<string | null> {
  const env = deps.env ?? process.env
  const platform = deps.platform ?? process.platform
  const home = deps.home ?? homedir()
  const exists = deps.exists ?? isFile
  const binName = platform === 'win32' ? 'orca.cmd' : 'orca'
  const candidates: string[] = []
  const execPath = deps.execPath ?? process.execPath
  if (execPath) {
    const macosDir = dirname(execPath)
    candidates.push(join(macosDir, '..', 'Resources', 'bin', binName))
    candidates.push(join(macosDir, 'resources', 'bin', binName))
  }
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir) {
      candidates.push(join(dir, binName))
    }
  }
  if (platform === 'darwin') {
    candidates.push(
      join('/Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'),
      join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca')
    )
  } else if (platform === 'win32') {
    candidates.push(
      join(
        env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'),
        'Programs',
        'Orca',
        'resources',
        'bin',
        binName
      )
    )
  } else {
    candidates.push(
      '/usr/local/bin/orca',
      join(home, '.local', 'bin', 'orca'),
      '/opt/Orca/resources/bin/orca'
    )
  }
  for (const candidate of candidates) {
    if (await exists(candidate)) {
      return candidate
    }
  }
  return null
}

export function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > 300 ? `${line.slice(0, 300)}…` : line
}

/** 真正执行 orca 的 RunOrca。 */
export function createRunOrca(options: { timeoutMs?: number } = {}): RunOrca {
  const timeout = options.timeoutMs ?? 30_000
  return async (args) => {
    const file = await locateOrcaCli()
    if (!file) {
      throw new OrcaCliError(
        '找不到 orca 命令行工具，请确认已安装 Orca 应用，并在设置里安装命令行（orca 命令）'
      )
    }
    return new Promise<string>((resolve, reject) => {
      execFile(
        file,
        args,
        { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: process.env },
        (error, stdout, stderr) => {
          if (!error) {
            resolve(stdout)
            return
          }
          if (error.killed) {
            reject(new OrcaCliError(`orca 命令执行超过 ${Math.round(timeout / 1000)} 秒，已中止`))
            return
          }
          const detail = firstLine(
            describeFailure(error.stdout ?? stdout) || stderr || error.message
          )
          reject(new OrcaCliError(detail || 'orca 命令执行失败'))
        }
      )
    })
  }
}

/** orca --json 失败时 stdout 里是 { ok:false, error:{ message } }；取不到返回空串。 */
export function describeFailure(stdout: string): string {
  try {
    const parsed: unknown = JSON.parse(stdout)
    const error = isRecord(parsed) ? parsed.error : undefined
    if (typeof error === 'string') {
      return error
    }
    if (isRecord(error) && typeof error.message === 'string') {
      return error.message
    }
  } catch {
    // 不是 JSON，交给调用方用 stderr。
  }
  return ''
}

function parseJson(stdout: string): unknown {
  try {
    return JSON.parse(stdout)
  } catch {
    throw new OrcaCliError('orca 返回的内容无法解析')
  }
}

/** 实时读取 `orca bot list`，返回可指派的 Bot。 */
export async function listBots(run: RunOrca): Promise<BotInfo[]> {
  const parsed = parseJson(await run(['bot', 'list', '--json']))
  if (!isRecord(parsed)) {
    throw new OrcaCliError('orca 返回的 Bot 列表格式不对')
  }
  if (parsed.ok === false) {
    const message = isRecord(parsed.error) ? parsed.error.message : undefined
    throw new OrcaCliError(typeof message === 'string' ? message : 'orca 返回失败')
  }
  const bots = isRecord(parsed.result) ? parsed.result.bots : undefined
  if (!Array.isArray(bots)) {
    throw new OrcaCliError('orca 返回的 Bot 列表格式不对')
  }
  const out: BotInfo[] = []
  for (const item of bots) {
    const bot = isRecord(item) ? item : null
    if (bot && typeof bot.name === 'string' && bot.name !== '') {
      out.push({
        name: bot.name,
        agent: typeof bot.agent === 'string' ? bot.agent : '',
        specialty: typeof bot.specialty === 'string' ? bot.specialty : '',
        paused: bot.paused === true
      })
    }
  }
  return out
}
