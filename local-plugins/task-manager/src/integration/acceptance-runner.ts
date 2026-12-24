// 按项目设置读用例、启动 / 停止后台验收、读取结果。
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  checkAcceptance,
  matchResult,
  panelResult,
  refIn,
  type ResultFile
} from '../domain/acceptance'
import type { RunCase } from '../domain/acceptance-cases'
import type { AcceptanceCase, AcceptanceResult, AcceptanceRun } from '../domain/task-model'
import type { ShotImage } from '../protocol'
import {
  loadCases,
  manualIdsOf,
  readCases,
  registration,
  type AcceptanceTarget
} from './acceptance-case-loader'
import { AcceptanceError } from './acceptance-error'
import { discardRun, launch, removeWorkDir } from './acceptance-launch'
import { manualView, rememberManualOnly, type ManualView } from './acceptance-marks'
import { killRunGroup } from './acceptance-process'
import { findProject } from './acceptance-projects'
import type { OpenFile } from './open-file'
import {
  listRuns,
  matchingRecords,
  probeRun,
  readJson,
  readRun,
  runShots,
  runsRoot,
  type RunRecord
} from './acceptance-runs'
import { copyShots } from './shot-images'

export type { AcceptanceTarget }

/** 先写临时文件再改名：run.json 不会只写一半。 */
async function writeWhole(path: string, text: string): Promise<void> {
  await writeFile(`${path}.tmp`, text)
  await rename(`${path}.tmp`, path)
}

export const EVIDENCE_DIR_ENV = 'ORCA_TASK_MANAGER_EVIDENCE_DIR'

export async function listAcceptanceCases(target: AcceptanceTarget): Promise<{
  ref: string
  products: string[]
  projectId: string
  projectRoot: string
  cases: AcceptanceCase[]
}> {
  const { acceptance, ref } = registration(target)
  const { project, cases } = await readCases(target.dataDir, acceptance, ref)
  await rememberManualOnly(target, acceptance, cases)
  return {
    ref: acceptance.ref,
    products: acceptance.products,
    projectId: project.id,
    projectRoot: project.root,
    cases: cases.map(({ id, title, scenario, manual }) => ({ id, title, scenario, manual }))
  }
}

const starting = new Set<string>()
const stopping = new Map<string, Promise<void>>()

const targetKey = ({ dataDir, taskId, itemId }: AcceptanceTarget): string =>
  `${dataDir}\n${taskId}\n${itemId}`

/** 每个对象点过几次「验收」。 */
const startCounts = new Map<string, number>()

/** 返回的函数：此刻有启动在进行，或从现在起又点过「验收」（执行记录可能还没写出）时为 true。 */
export function watchStarts(target: AcceptanceTarget): () => boolean {
  const key = targetKey(target)
  const before = startCounts.get(key)
  return () => starting.has(key) || startCounts.get(key) !== before
}

export async function startAcceptance(
  target: AcceptanceTarget,
  options: {
    pluginDir: string
    platform?: string
    /** 仅测试用：制造启动前 / 启动后的失败。 */
    node?: string
    writeRecord?: (path: string, text: string) => Promise<void>
  }
): Promise<AcceptanceRun> {
  const { dataDir, taskId, itemId } = target
  const busy = (): AcceptanceError => new AcceptanceError('busy', '正在验收中，请等它跑完或先停止')
  if ((options.platform ?? process.platform) === 'win32') {
    throw new AcceptanceError('unsupported', '暂不支持在 Windows 上从面板运行验收')
  }
  // 占位在任何 await 之前：并发点击只启动一份。
  const key = targetKey(target)
  if (starting.has(key) || stopping.has(key)) {
    throw busy()
  }
  starting.add(key)
  startCounts.set(key, (startCounts.get(key) ?? 0) + 1)
  try {
    const { acceptance, ref } = registration(target)
    for (const record of await listRuns(dataDir, taskId, itemId)) {
      if ((await probeRun(dataDir, record)).running) {
        throw busy()
      }
    }
    const project = await findProject(dataDir, acceptance, ref.repo)
    const listed = await loadCases(project, ref)
    const manual = manualIdsOf(listed)
    const cases: RunCase[] = listed
      .filter((item) => !item.manual)
      .map(({ id, title, scenario, reportName, tapName }) => ({
        id,
        title,
        scenario,
        reportName,
        tapName
      }))
    // 固定版本的验收脚本在 suites 为空时会判失败。
    if (cases.length === 0) {
      throw new AcceptanceError('invalid', '这份清单只有人工用例，不需要开始验收，请直接逐条标记')
    }
    const startedAt = new Date().toISOString()
    const runId = `acc-${startedAt.replace(/\D/g, '').slice(0, 14)}-${randomBytes(4).toString('hex')}`
    const runDir = join(runsRoot(dataDir), runId)
    const snapshot = { ref: acceptance.ref, products: [...acceptance.products] }
    // 上面读文件期间可能有人点了停止。
    if (stopping.has(key)) {
      throw busy()
    }
    let record: RunRecord
    let pid: number | null = null
    try {
      await mkdir(runDir, { recursive: true })
      await writeFile(
        join(runDir, 'repos.json'),
        JSON.stringify({ [project.qaName]: project.qaPath })
      )
      // 开始时的设置写进执行目录：之后改设置不影响这一次。
      const { runnerSource: source, runnerSha: sha, profile, envFile } = project
      // 给验收脚本的是带用例目录的完整写法；run.json 仍记登记的短写法。
      const scriptRef = refIn(project.casesDir, ref)
      await writeFile(
        join(runDir, 'request.json'),
        // taskId / itemId：run.json 读不出来时，命令靠它认出是谁的执行。
        JSON.stringify({
          taskId,
          itemId,
          ...snapshot,
          ref: scriptRef,
          source,
          sha,
          profile,
          envFile
        })
      )
      const launcher = join(options.pluginDir, 'bin', 'acceptance-launcher.mjs')
      pid = await launch(options.node ?? 'node', launcher, runDir)
      record = {
        runId,
        taskId,
        itemId,
        caseName: ref.caseName,
        ...snapshot,
        startedAt,
        pid,
        cases,
        manual
      }
      const write = options.writeRecord ?? writeWhole
      await write(join(runDir, 'run.json'), JSON.stringify(record))
    } catch (error) {
      let reason = error instanceof Error ? error.message : String(error)
      await discardRun(runDir, pid).catch((cleanup: unknown) => {
        reason += `；清理也失败了（${runDir}）：${cleanup instanceof Error ? cleanup.message : String(cleanup)}`
      })
      throw new AcceptanceError('start_failed', `启动验收失败：${reason}`)
    }
    return await readRun(dataDir, record)
  } finally {
    starting.delete(key)
  }
}

export type AcceptanceStatus = { run: AcceptanceRun | null } & ManualView

export async function acceptanceStatus(target: AcceptanceTarget): Promise<AcceptanceStatus> {
  const { acceptance } = target
  const ref = acceptance ? checkAcceptance(acceptance) : null
  // 没有合格登记就没有与之一致的执行。
  if (!acceptance || !ref) {
    return { run: null, manualIds: null, manual: {}, marksCorrupt: false }
  }
  const records = await listRuns(target.dataDir, target.taskId, target.itemId)
  // 同时只有一份在跑且上一份结束才能开下一份，所以在跑的只可能是最新这份。
  const [latest] = matchingRecords(records, acceptance)
  const run = latest ? await readRun(target.dataDir, latest) : null
  return { run, ...(await manualView(target, acceptance, ref)) }
}

const missingShot = (): AcceptanceError =>
  new AcceptanceError('not_found', '找不到这张截图，可能已经重新验收过')

/** 请求里的值都不可信：只认当前最近一次执行里重新列出来的文件，不拼路径。 */
async function listedShots(target: AcceptanceTarget, shot: { runId: string; caseId: string }) {
  const { acceptance, dataDir, taskId, itemId } = target
  if (!acceptance || !checkAcceptance(acceptance)) {
    throw missingShot()
  }
  const [latest] = matchingRecords(await listRuns(dataDir, taskId, itemId), acceptance)
  if (!latest || latest.runId !== shot.runId) {
    throw missingShot()
  }
  const { byCase, paths } = await runShots(dataDir, latest)
  const names = Object.hasOwn(byCase, shot.caseId) ? byCase[shot.caseId] : []
  return { names, paths }
}

export async function openShot(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string; name: string },
  open: OpenFile
): Promise<void> {
  const { names, paths } = await listedShots(target, shot)
  const path = names.includes(shot.name) ? paths.get(shot.name) : undefined
  if (!path) {
    throw missingShot()
  }
  try {
    await open(path)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new AcceptanceError('open_failed', `打不开截图：${reason}`)
  }
}

export async function shotImages(
  target: AcceptanceTarget,
  shot: { runId: string; caseId: string },
  imagesDir: () => Promise<string>
): Promise<{ images: ShotImage[] }> {
  const { names, paths } = await listedShots(target, shot)
  const files = names.flatMap((name) => {
    const path = paths.get(name)
    return path ? [{ name, path }] : []
  })
  const images =
    files.length > 0
      ? await copyShots(await imagesDir(), { itemId: target.itemId, runId: shot.runId }, files)
      : null
  if (!images) {
    throw missingShot()
  }
  return { images }
}

async function stopRuns({ dataDir, taskId, itemId }: AcceptanceTarget): Promise<void> {
  // 登记换过或取消之后，旧的执行仍要能停。
  for (const record of await listRuns(dataDir, taskId, itemId)) {
    // running 即已确认进程组属于本次执行。
    if (!(await probeRun(dataDir, record)).running) {
      continue
    }
    const runDir = join(runsRoot(dataDir), record.runId)
    const marker = JSON.stringify({ at: new Date().toISOString() })
    await writeFile(join(runDir, 'stopping.json'), marker)
    await killRunGroup(record.pid)
    await writeFile(join(runDir, 'stopped.json'), marker)
    await removeWorkDir(runDir)
  }
}

export async function stopAcceptance(target: AcceptanceTarget): Promise<AcceptanceStatus> {
  const key = targetKey(target)
  let pending = stopping.get(key)
  if (!pending) {
    // 停完之前不能开始新的一份。
    pending = stopRuns(target).finally(() => stopping.delete(key))
    stopping.set(key, pending)
  }
  await pending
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

/** 新的在前逐份看，读到第一份有结果的为止；停止与在跑的不算结果。 */
async function latestPanelResult(
  dataDir: string,
  records: readonly RunRecord[]
): Promise<AcceptanceResult | null> {
  for (const record of records) {
    const { stoppedAt, running } = await probeRun(dataDir, record)
    if (!stoppedAt && !running) {
      const result = panelResult(await readRun(dataDir, record))
      if (result) {
        return result
      }
    }
  }
  return null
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
  const panel = await latestPanelResult(dataDir, matchingRecords(records, acceptance))
  return matchResult(acceptance, files.flat(), panel ? [panel] : [])
}
