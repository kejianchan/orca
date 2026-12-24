// 读出一份登记的结论。通过的口径就是命令的完成门槛（bin/task-gate.mjs）。
import { checkGate, latestRun } from '../../bin/task-gate.mjs'
import { checkAcceptance } from '../domain/acceptance'
import type { Verdict } from '../domain/acceptance-link'
import { findRegistration, type StoredMark } from '../domain/acceptance-manual'
import type { AcceptanceTarget } from './acceptance-case-loader'
import { readManual } from './acceptance-manual-store'
import { probeRun, readRun, runsRoot } from './acceptance-runs'

/** 这份登记当前的标记原文：锁内比对，读结论之后有人改标就放弃这次结果。 */
export async function marksSnapshot(target: AcceptanceTarget): Promise<string> {
  const { acceptance, dataDir, itemId } = target
  const { file, corrupt } = await readManual(dataDir, itemId)
  return JSON.stringify([corrupt, acceptance ? (findRegistration(file, acceptance) ?? null) : null])
}

const PENDING: Verdict = { kind: 'pending', recoverable: false }
const latestOf = (marks: readonly StoredMark[]): number[] =>
  marks.map((mark) => Date.parse(mark.at) || 0)

export async function readVerdict(target: AcceptanceTarget): Promise<Verdict> {
  const { acceptance, dataDir, taskId, itemId } = target
  if (!acceptance || !checkAcceptance(acceptance)) {
    return PENDING
  }
  const { file, corrupt } = await readManual(dataDir, itemId)
  const entry = findRegistration(file, acceptance)
  const marks = Object.entries(entry?.marks ?? {})
  const failedMarks = marks.filter(([, mark]) => mark.status === 'failed')
  const { record, lost } = await latestRun(runsRoot(dataDir), taskId, itemId, acceptance)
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
      ? await checkGate(dataDir, item, item)
      : await checkGate(dataDir, gateTask, item)
  if (refusal === null) {
    return { kind: 'passed', at: Math.max(runEnd, ...latestOf(marks.map(([, mark]) => mark))) }
  }
  const manual = record?.manual ?? entry?.manual ?? []
  const open = manual.some((id) => entry?.marks[id]?.status !== 'passed')
  return {
    kind: 'pending',
    recoverable: open && (record ? run?.state === 'passed' : entry?.manualOnly === true)
  }
}
