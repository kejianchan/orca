// 打回修复：这一轮的失败清单与是否已打回。纯函数，面板与后台共用。
import { registrationId } from './acceptance-link'
import { findSubtask } from './subtask-rules'
import type {
  AcceptanceManualMark,
  AcceptanceRef,
  AcceptanceRun,
  SendBackRecord,
  SubTask,
  Task,
  TaskStatus
} from './task-model'

export type SendBackTarget = {
  /** 记录所在的子任务：子任务借用父任务用例时为 null。 */
  subId: string | null
  /** 登记与打回记录所在的对象。 */
  item: Task | SubTask
  /** 收件 Bot；null = 没有负责人。 */
  bot: string | null
  /** 已完成 / 待发布 / 已取消：不能打回。 */
  closed: boolean
}

const SHUT: readonly TaskStatus[] = ['done', 'release', 'cancelled']

/** 子任务不存在返回 null。 */
export function sendBackTarget(task: Task, subId: string | null): SendBackTarget | null {
  const sub = subId ? findSubtask(task, subId) : null
  if (subId && !sub) {
    return null
  }
  const own = sub && (sub.acceptance || !task.acceptance) ? sub : null
  const item = own ?? task
  return {
    subId: own?.id ?? null,
    item,
    bot: own?.assignee ?? task.assignee,
    // 借用父任务用例时也看正在看的子任务；父任务「待发布」时子任务仍可指派，这里与指派一致。
    closed:
      SHUT.includes(item.status) ||
      (sub !== undefined && sub !== null && SHUT.includes(sub.status)) ||
      task.status === 'done' ||
      task.status === 'cancelled'
  }
}

export type SendBackInput = {
  /** sendBackTarget().item.activity */
  activity: readonly { at: string; to: string; sendBack?: SendBackRecord }[]
  acceptance: AcceptanceRef | null | undefined
  /** 以下三项取自同一次 acceptance.status。 */
  run: AcceptanceRun | null
  manualIds: readonly string[] | null
  manual: Readonly<Record<string, AcceptanceManualMark>>
}

export type SendBackState = {
  /** 当前这一轮的执行编号；没跑过为 null。 */
  runId: string | null
  /** 这一轮全部失败用例，自动在前、人工在后。 */
  failed: { id: string; manual: boolean }[]
  /** 还没打回的失败用例编号；非空才显示按钮。 */
  pending: string[]
  /** 本轮最近一次打回；没打回过为 null。 */
  last: { at: string; bot: string; caseIds: string[] } | null
  /** 还没标的人工用例数。 */
  unmarked: number
}

export function sendBackState(input: SendBackInput): SendBackState {
  const { acceptance, run, manual } = input
  const manualIds = input.manualIds ?? []
  const runId = run?.runId ?? null
  const registered = acceptance ? registrationId(acceptance) : null
  const sent = input.activity.filter(
    (entry) => entry.sendBack?.registered === registered && entry.sendBack.runId === runId
  )
  const auto =
    run?.state === 'failed'
      ? Object.entries(run.cases)
          .filter(([, result]) => result.status === 'failed')
          .map(([id]) => ({ id, manual: false }))
      : []
  const marked = manualIds
    .filter((id) => manual[id]?.status === 'failed')
    .map((id) => ({ id, manual: true }))
  const failed = !acceptance || run?.state === 'running' ? [] : [...auto, ...marked]
  // 后写的覆盖先写的：每条用例最近一次打回它的记录。
  const lastSent = new Map(
    sent.flatMap(({ sendBack }) => (sendBack?.caseIds ?? []).map((id) => [id, sendBack] as const))
  )
  const pending = failed
    .filter(({ id, manual: byHand }) => {
      const before = lastSent.get(id)
      if (!before) {
        return true
      }
      const { reasons = {} } = before
      return byHand && Object.hasOwn(reasons, id) && reasons[id] !== manual[id].reason
    })
    .map((item) => item.id)
  const latest = sent.at(-1)
  return {
    runId,
    failed,
    pending,
    last: latest?.sendBack
      ? { at: latest.at, bot: latest.to, caseIds: latest.sendBack.caseIds }
      : null,
    unmarked: manualIds.filter((id) => !manual[id]).length
  }
}
