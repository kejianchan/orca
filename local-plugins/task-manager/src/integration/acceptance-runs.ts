// 执行目录 <数据目录>/acceptance-runs/<runId>/：状态只由这里的文件与进程是否存活得出。
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunCase } from '../domain/acceptance-cases'
import { matchesRegistration } from '../domain/acceptance'
import { judgeRun, outcomeState } from '../domain/acceptance-run'
import type { AcceptanceRef, AcceptanceRun } from '../domain/task-model'
import { isRecord } from '../type-guards'
import { isRunAlive } from './acceptance-process'
import { listShots, type Shots } from './acceptance-shots'

export type RunRecord = {
  runId: string
  taskId: string
  itemId: string
  caseName: string
  ref: string
  products: string[]
  startedAt: string
  pid: number
  /** 只含自动用例。 */
  cases: RunCase[]
  /** 清单里的人工用例编号；旧版写的记录没有。 */
  manual?: string[]
}

export const runsRoot = (dataDir: string): string => join(dataDir, 'acceptance-runs')

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

const readText = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '')
const names = (path: string): Promise<string[]> => readdir(path).catch(() => [])

function isRecordFile(value: unknown): value is RunRecord {
  return (
    isRecord(value) &&
    typeof value.runId === 'string' &&
    typeof value.taskId === 'string' &&
    typeof value.itemId === 'string' &&
    typeof value.caseName === 'string' &&
    typeof value.ref === 'string' &&
    typeof value.startedAt === 'string' &&
    typeof value.pid === 'number' &&
    Array.isArray(value.products) &&
    Array.isArray(value.cases)
  )
}

/** 某任务 / 子任务的执行记录，新的在前。 */
export async function listRuns(
  dataDir: string,
  taskId: string,
  itemId: string
): Promise<RunRecord[]> {
  const root = runsRoot(dataDir)
  const records = await Promise.all(
    (await names(root)).map((name) => readJson(join(root, name, 'run.json')))
  )
  return records
    .filter(isRecordFile)
    .filter((record) => record.taskId === taskId && record.itemId === itemId)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

/** Runner 在证据根下的目录：权威执行与本地执行两种布局。 */
async function evidenceRuns(dir: string, caseName: string): Promise<string[]> {
  const roots = [join(dir, 'evidence', caseName), join(dir, 'evidence', '_local', caseName)]
  const found = await Promise.all(
    roots.map(async (root) =>
      (await readdir(root, { withFileTypes: true }).catch(() => []))
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(root, entry.name))
    )
  )
  return found.flat()
}

async function findResult(record: RunRecord, evidence: readonly string[]) {
  for (const dir of evidence) {
    const json = await readJson(join(dir, 'result.json'))
    if (matchesRegistration(json, record) && outcomeState(json)) {
      return { json, dir }
    }
  }
  return null
}

async function readReports(evidence: readonly string[]) {
  const taps: string[] = []
  const junits: string[] = []
  for (const dir of evidence) {
    for (const suite of (await names(join(dir, 'raw'))).sort()) {
      const raw = join(dir, 'raw', suite)
      for (const file of await names(raw)) {
        if (file === 'progress.tap') {
          taps.push(await readText(join(raw, file)))
        } else if (file.endsWith('.xml')) {
          junits.push(await readText(join(raw, file)))
        }
      }
    }
  }
  return { taps, junits }
}

const modifiedAt = async (path: string): Promise<string> =>
  (await stat(path).catch(() => null))?.mtime.toISOString() ?? ''

/** 这次执行的截图；只认自动用例。 */
export async function runShots(dataDir: string, record: RunRecord): Promise<Shots> {
  const dir = join(runsRoot(dataDir), record.runId)
  return listShots(
    dir,
    await evidenceRuns(dir, record.caseName),
    record.cases.map((item) => item.id)
  )
}

/** 停止标记与进程存活；不读日志和报告。 */
export async function probeRun(dataDir: string, record: RunRecord) {
  const dir = join(runsRoot(dataDir), record.runId)
  // stopping = 发起过停止；stopped = 确认进程已结束。
  const stopping = await readJson(join(dir, 'stopping.json'))
  const stopped = await readJson(join(dir, 'stopped.json'))
  const readExit = () => readJson(join(dir, 'exit.json'))
  let exit = await readExit()
  let alive = false
  if (!stopped && (stopping || !exit)) {
    alive = await isRunAlive(record.pid, record.runId)
    if (!alive && !exit) {
      // 脚本可能刚好在两次读取之间记下退出码并结束。
      exit = await readExit()
    }
  }
  const marker = stopped ?? (alive ? null : stopping)
  // 停止没成功、进程还在：仍算在跑，可以再停。
  const running = !marker && alive && (!exit || Boolean(stopping))
  return {
    stoppedAt: isRecord(marker) ? String(marker.at) : null,
    exit: running ? null : exit,
    alive,
    running
  }
}

export async function readRun(dataDir: string, record: RunRecord): Promise<AcceptanceRun> {
  const dir = join(runsRoot(dataDir), record.runId)
  const { stoppedAt, exit, alive } = await probeRun(dataDir, record)
  // 退出记录之后再读证据，这时 result.json 已经写完。
  const evidence = await evidenceRuns(dir, record.caseName)
  const result = await findResult(record, evidence)
  const output = join(dir, 'output.log')
  const run = judgeRun({
    ...record,
    ...(await readReports(evidence)),
    stoppedAt,
    result: result?.json ?? null,
    exit: isRecord(exit) ? { code: typeof exit.code === 'number' ? exit.code : null } : null,
    alive,
    output: await readText(output),
    endedAt: isRecord(exit) ? String(exit.at) : await modifiedAt(output),
    evidenceDir: result?.dir ?? evidence[0] ?? ''
  })
  // 截图列不出来不影响执行状态。
  const shots = await runShots(dataDir, record).catch(() => null)
  return shots && Object.keys(shots.byCase).length > 0 ? { ...run, shots: shots.byCase } : run
}

/** 与登记完全一致的记录，保持新的在前。 */
export function matchingRecords(
  records: readonly RunRecord[],
  acceptance: AcceptanceRef
): RunRecord[] {
  const products = [...acceptance.products].sort().join(' ')
  return records.filter(
    (record) => record.ref === acceptance.ref && [...record.products].sort().join(' ') === products
  )
}
