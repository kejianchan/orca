// 按项目设置读用例、启动 / 停止后台验收、读取结果。
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  checkAcceptance,
  matchResult,
  panelResult,
  type ParsedRef,
  type ResultFile
} from '../domain/acceptance'
import { parseCases, type RunCase } from '../domain/acceptance-cases'
import type {
  AcceptanceCase,
  AcceptanceProject,
  AcceptanceRef,
  AcceptanceResult,
  AcceptanceRun
} from '../domain/task-model'
import { AcceptanceError } from './acceptance-error'
import { git } from './acceptance-paths'
import { killRunGroup } from './acceptance-process'
import { findProject } from './acceptance-projects'
import {
  listRuns,
  readJson,
  readMatchingRuns,
  readRun,
  runsRoot,
  type RunRecord
} from './acceptance-runs'

export const EVIDENCE_DIR_ENV = 'ORCA_TASK_MANAGER_EVIDENCE_DIR'

/** 面板请求针对的任务或子任务。 */
export type AcceptanceTarget = {
  dataDir: string
  taskId: string
  itemId: string
  acceptance: AcceptanceRef | null | undefined
}

const casesError = (reason: string): AcceptanceError =>
  new AcceptanceError('cases_unavailable', `读不到验收用例：${reason}`)

export function registration(target: AcceptanceTarget): {
  acceptance: AcceptanceRef
  ref: ParsedRef
} {
  const { acceptance } = target
  if (!acceptance) {
    throw new AcceptanceError('no_acceptance', '还没有登记验收用例，请让 Bot 提交代码后登记')
  }
  const ref = checkAcceptance(acceptance)
  if (!ref) {
    throw new AcceptanceError('no_acceptance', '登记的验收用例格式不合法，请让 Bot 重新登记')
  }
  return { acceptance, ref }
}

/** 只读登记提交里的对象，不看工作区。 */
async function loadCases(project: AcceptanceProject, ref: ParsedRef): Promise<RunCase[]> {
  const read = (file: string): Promise<string> =>
    git(project.qaPath, ['cat-file', 'blob', `${ref.sha}:cases/${ref.caseName}/${file}`]).catch(
      () => {
        throw casesError(
          `用例仓库 ${project.qaPath} 里读不到登记提交的 cases/${ref.caseName}/${file}`
        )
      }
    )
  const [manifest, markdown] = await Promise.all([read('manifest.json'), read('acceptance.md')])
  let parsed: unknown
  try {
    parsed = JSON.parse(manifest)
  } catch {
    throw casesError('manifest.json 不是合法 JSON')
  }
  const cases = parseCases(parsed, markdown)
  if (!cases) {
    throw casesError('manifest.json 格式不对（需要 suites[].tests[]，测试编号不重复）')
  }
  return cases
}

export async function listAcceptanceCases(target: AcceptanceTarget): Promise<{
  ref: string
  products: string[]
  projectId: string
  projectRoot: string
  cases: AcceptanceCase[]
}> {
  const { acceptance, ref } = registration(target)
  const project = await findProject(target.dataDir, acceptance, ref.repo)
  const cases = await loadCases(project, ref)
  return {
    ref: acceptance.ref,
    products: acceptance.products,
    projectId: project.id,
    projectRoot: project.root,
    cases: cases.map(({ id, title, scenario }) => ({ id, title, scenario }))
  }
}

/** 启动脚本的环境：去掉会改变 node 行为或让脚本以为身处别的会话的变量。 */
function scriptEnv(registry: string): Record<string, string | undefined> {
  // 用例仓库位置只来自本次执行的地址表。
  const env: Record<string, string | undefined> = { ...process.env, QA_REPOS_FILE: registry }
  for (const key of [
    'BUN_BE_BUN',
    'BUN_OPTIONS',
    'CLAUDECODE',
    'ELECTRON_RUN_AS_NODE',
    'NODE_OPTIONS',
    'NODE_TEST_CONTEXT'
  ]) {
    delete env[key]
  }
  return env
}

/** 独立进程组，不随插件后台退出；返回进程号。 */
async function launch(launcher: string, runDir: string): Promise<number> {
  const output = openSync(join(runDir, 'output.log'), 'a')
  try {
    const child = spawn('node', [launcher, runDir], {
      detached: true,
      stdio: ['ignore', output, output],
      env: scriptEnv(join(runDir, 'repos.json'))
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    child.unref()
    if (!child.pid) {
      throw new Error('没有拿到进程号')
    }
    return child.pid
  } finally {
    closeSync(output)
  }
}

const starting = new Set<string>()

export async function startAcceptance(
  target: AcceptanceTarget,
  options: { pluginDir: string; platform?: string }
): Promise<AcceptanceRun> {
  const { dataDir, taskId, itemId } = target
  const busy = (): AcceptanceError => new AcceptanceError('busy', '正在验收中，请等它跑完或先停止')
  if ((options.platform ?? process.platform) === 'win32') {
    throw new AcceptanceError('unsupported', '暂不支持在 Windows 上从面板运行验收')
  }
  // 占位在任何 await 之前：并发点击只启动一份。
  const key = `${dataDir}\n${taskId}\n${itemId}`
  if (starting.has(key)) {
    throw busy()
  }
  starting.add(key)
  try {
    const { acceptance, ref } = registration(target)
    for (const record of await listRuns(dataDir, taskId, itemId)) {
      if ((await readRun(dataDir, record)).state === 'running') {
        throw busy()
      }
    }
    const project = await findProject(dataDir, acceptance, ref.repo)
    const cases = await loadCases(project, ref)
    const startedAt = new Date().toISOString()
    const runId = `acc-${startedAt.replace(/\D/g, '').slice(0, 14)}-${randomBytes(4).toString('hex')}`
    const runDir = join(runsRoot(dataDir), runId)
    const snapshot = { ref: acceptance.ref, products: [...acceptance.products] }
    let record: RunRecord
    try {
      await mkdir(runDir, { recursive: true })
      await writeFile(
        join(runDir, 'repos.json'),
        JSON.stringify({ [project.qaName]: project.qaPath })
      )
      // 开始时的设置写进执行目录：之后改设置不影响这一次。
      const { runnerSource: source, runnerSha: sha, profile, envFile } = project
      await writeFile(
        join(runDir, 'request.json'),
        JSON.stringify({ ...snapshot, source, sha, profile, envFile })
      )
      const pid = await launch(join(options.pluginDir, 'bin', 'acceptance-launcher.mjs'), runDir)
      record = {
        runId,
        taskId,
        itemId,
        caseName: ref.caseName,
        ...snapshot,
        startedAt,
        pid,
        cases
      }
      await writeFile(join(runDir, 'run.json'), JSON.stringify(record))
    } catch (error) {
      throw new AcceptanceError(
        'start_failed',
        `启动验收失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
    return await readRun(dataDir, record)
  } finally {
    starting.delete(key)
  }
}

export async function acceptanceStatus(
  target: AcceptanceTarget
): Promise<{ run: AcceptanceRun | null }> {
  const { acceptance } = target
  // 没有合格登记就没有与之一致的执行。
  if (!acceptance || !checkAcceptance(acceptance)) {
    return { run: null }
  }
  const records = await listRuns(target.dataDir, target.taskId, target.itemId)
  const runs = await readMatchingRuns(target.dataDir, records, acceptance)
  return { run: runs.find((run) => run.state === 'running') ?? runs[0] ?? null }
}

/** 被强制结束时启动进程来不及清理临时克隆。 */
async function removeWorkDir(runDir: string): Promise<void> {
  const work = await readFile(join(runDir, 'work-dir'), 'utf8').catch(() => '')
  if (basename(work).startsWith('orca-acc-') && join(work, '..') === join(tmpdir())) {
    await rm(work, { recursive: true, force: true })
  }
}

export async function stopAcceptance(
  target: AcceptanceTarget
): Promise<{ run: AcceptanceRun | null }> {
  const { dataDir, taskId, itemId } = target
  // 登记换过或取消之后，旧的执行仍要能停。
  for (const record of await listRuns(dataDir, taskId, itemId)) {
    if ((await readRun(dataDir, record)).state !== 'running') {
      continue
    }
    // state 为 running 即已确认进程组属于本次执行。
    const runDir = join(runsRoot(dataDir), record.runId)
    await writeFile(join(runDir, 'stopped.json'), JSON.stringify({ at: new Date().toISOString() }))
    await killRunGroup(record.pid)
    await removeWorkDir(runDir)
  }
  return acceptanceStatus(target)
}

async function readResultFiles(root: string, local: boolean): Promise<ResultFile[]> {
  const runs = await readdir(root).catch(() => [])
  const files = await Promise.all(
    runs.map(async (run): Promise<ResultFile | null> => {
      const dir = join(root, run)
      const json = await readJson(join(dir, 'result.json'))
      return json === null ? null : { json, local, dir }
    })
  )
  return files.filter((file): file is ResultFile => file !== null)
}

export async function readAcceptanceResult(
  target: AcceptanceTarget
): Promise<AcceptanceResult | undefined> {
  const { acceptance, dataDir, taskId, itemId } = target
  // 用例名会拼进路径：格式不合格的登记不读。
  const ref = acceptance ? checkAcceptance(acceptance) : null
  if (!acceptance || !ref) {
    return undefined
  }
  const root = process.env[EVIDENCE_DIR_ENV] || join(homedir(), 'qa-evidence')
  const files = await Promise.all([
    readResultFiles(join(root, ref.caseName), false),
    readResultFiles(join(root, '_local', ref.caseName), true)
  ])
  const records = await listRuns(dataDir, taskId, itemId)
  const panel = (await readMatchingRuns(dataDir, records, acceptance))
    .map(panelResult)
    .filter((result): result is AcceptanceResult => result !== null)
  return matchResult(acceptance, files.flat(), panel)
}
