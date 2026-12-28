// 读出一份登记的结论。通过的口径就是命令的完成门槛（bin/task-gate.mjs）。
import { join } from 'node:path'
import { checkGate, latestRun, scanRuns, type ScanRuns } from '../../bin/task-gate.mjs'
import { checkAcceptance } from '../domain/acceptance'
import type { AcceptanceRef } from '../domain/task-model'
import type { Verdict } from '../domain/acceptance-link'
import { findRegistration, type StoredMark } from '../domain/acceptance-manual'
import type { AcceptanceTarget } from './acceptance-case-loader'
import { readManual } from './acceptance-manual-store'
import { probeRun, readJson, readRun, runsRoot } from './acceptance-runs'

/** 这份登记当前的标记原文：锁内比对，读结论之后有人改标就放弃这次结果。 */
export async function marksSnapshot(target: AcceptanceTarget): Promise<string> {
  const { acceptance, dataDir, itemId } = target
  const { file, corrupt } = await readManual(dataDir, itemId)
  return JSON.stringify([corrupt, acceptance ? (findRegistration(file, acceptance) ?? null) : null])
}

/** 跨轮保留的结论（只记通过 / 失败）；执行记录、退出记录、标记都没变就直接用。 */
export type VerdictCache = Map<string, { seen: string; verdict: Verdict }>

/** 一轮联动内共用：执行目录只读一遍。 */
export function scanOnce(): ScanRuns {
  const scans = new Map<string, ReturnType<ScanRuns>>()
  return (root) => {
    const scan = scans.get(root) ?? scanRuns(root)
    scans.set(root, scan)
    return scan
  }
}

const PENDING: Verdict = { kind: 'pending', recoverable: false }
const latestOf = (marks: readonly StoredMark[]): number[] =>
  marks.map((mark) => Date.parse(mark.at) || 0)

/** marks 是调用方刚取的 marksSnapshot。 */
export async function readVerdict(
  target: AcceptanceTarget,
  marks: string,
  scan: ScanRuns,
  cache: VerdictCache
): Promise<Verdict> {
  const { acceptance, dataDir, taskId, itemId } = target
  if (!acceptance || !checkAcceptance(acceptance)) {
    return PENDING
  }
  const root = runsRoot(dataDir)
  const latest = await latestRun(root, taskId, itemId, acceptance, scan)
  const exit = latest.record ? await readJson(join(root, latest.record.runId, 'exit.json')) : null
  const key = JSON.stringify([dataDir, taskId, itemId])
  const seen = JSON.stringify([latest, exit, marks])
  const known = cache.get(key)
  if (known?.seen === seen) {
    return known.verdict
  }
  const verdict = await judge({ ...target, acceptance }, latest, scan)
  // 未完可能只是暂时读不出来或还在跑，每轮重看。
  if (verdict.kind === 'pending') {
    cache.delete(key)
  } else {
    cache.set(key, { seen, verdict })
  }
  return verdict
}

async function judge(
  target: AcceptanceTarget & { acceptance: AcceptanceRef },
  { record, lost }: Awaited<ReturnType<typeof latestRun>>,
  scan: ScanRuns
): Promise<Verdict> {
  const { acceptance, dataDir, taskId, itemId } = target
  const { file, corrupt } = await readManual(dataDir, itemId)
  const entry = findRegistration(file, acceptance)
  const marks = Object.entries(entry?.marks ?? {})
  const failedMarks = marks.filter(([, mark]) => mark.status === 'failed')
  // 有更新的一次读不出来时，不能拿更早那次的结果下结论。
  const readable = !lost && record ? record : undefined
  const running = readable ? (await probeRun(dataDir, readable)).running : false
  const run = readable && !running ? await readRun(dataDir, readable) : undefined
  const runEnd = Date.parse(run?.finishedAt ?? '') || 0

  if (run?.state === 'failed' || failedMarks.length > 0) {
    const autoFailed =
      run?.state === 'failed'
        ? Object.entries(run.cases)
            .filter(([, item]) => item.status === 'failed')
            .map(([id]) => id)
        : []
    return {
      kind: 'failed',
      at: Math.max(
        run?.state === 'failed' ? runEnd : 0,
        ...latestOf(failedMarks.map(([, mark]) => mark))
      ),
      ids: [...autoFailed, ...failedMarks.map(([id]) => id).sort()]
    }
  }
  if (lost || running || corrupt) {
    return PENDING
  }
  const gateTask = { id: taskId }
  const item = { id: itemId, acceptance }
  // 任务自己的登记时两者是同一个对象，子任务的登记时不是（checkGate 靠它区分）。
  const refusal =
    itemId === taskId
      ? await checkGate(dataDir, item, item, scan)
      : await checkGate(dataDir, gateTask, item, scan)
  const manual = record?.manual ?? entry?.manual ?? []
  if (refusal === null) {
    return {
      kind: 'passed',
      at: Math.max(runEnd, ...latestOf(marks.map(([, mark]) => mark))),
      cases: { auto: record?.cases.length ?? 0, manual: manual.length }
    }
  }
  const open = manual.some((id) => entry?.marks[id]?.status !== 'passed')
  return {
    kind: 'pending',
    recoverable: open && (record ? run?.state === 'passed' : entry?.manualOnly === true)
  }
}
