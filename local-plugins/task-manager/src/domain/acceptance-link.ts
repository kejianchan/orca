// 验收结果联动任务状态。纯函数：结论由 integration/acceptance-verdict.ts 读出。
import {
  OWNER_NAME,
  isClosed,
  type AcceptanceRef,
  type ActivityLink,
  type SubTask,
  type Task,
  type TaskStatus
} from './task-model'
import { withNotice } from './pass-notice'
import { isFinished, registrationChange, stampAccepted } from './registration-change'

/** 一份登记的结论。recoverable = 自动全过、没有失败标记、只是人工没标完。 */
export type Verdict =
  | { kind: 'passed'; at: number; cases?: { auto: number; manual: number } }
  | { kind: 'failed'; at: number; ids: string[] }
  | { kind: 'pending'; recoverable: boolean }

export const registrationId = ({
  ref,
  products
}: Pick<AcceptanceRef, 'ref' | 'products'>): string => `${ref} ${[...products].sort().join(' ')}`

type StatusItem = {
  status: TaskStatus
  createdAt: string
  acceptedAs?: Task['acceptedAs']
  activity: readonly {
    at: string
    by: string
    action: string
    to: string
    note: string
    link?: ActivityLink
  }[]
}

type Entry = StatusItem['activity'][number]

function findFromEnd(item: StatusItem, matches: (entry: Entry) => boolean): Entry | undefined {
  for (let index = item.activity.length - 1; index >= 0; index -= 1) {
    if (matches(item.activity[index])) {
      return item.activity[index]
    }
  }
  return undefined
}

/** 指派时自动开工记在 assign 条目上；「重新验收通过」状态没动，不算变更。 */
const isChange = (entry: Entry & { from?: string | null }): boolean =>
  (entry.action === 'status' && entry.from !== entry.to) ||
  entry.action === 'create' ||
  (entry.action === 'assign' && entry.note.startsWith('状态由「'))

const lastChange = (item: StatusItem): Entry | undefined => findFromEnd(item, isChange)

export const changedAt = (item: StatusItem): number =>
  Date.parse(lastChange(item)?.at ?? item.createdAt)

/** 整条任务（含子任务）最后一次状态变更的时间。 */
export const taskChangedAt = (task: Task): number =>
  Math.max(...[task, ...(task.subtasks ?? [])].map((item) => changedAt(item) || 0))

const OPEN: readonly TaskStatus[] = ['todo', 'doing', 'review']
const linkedPass = (item: StatusItem): boolean =>
  isFinished(item.status) && lastChange(item)?.link?.kind === 'passed'

/** 完成之后登记换了、还有可跑的那一份。 */
const awaitsReacceptance = (item: Task | SubTask): boolean => {
  const change = registrationChange(item)
  return change !== null && change.kind !== 'removed'
}

/** 结论可能改变它时才需要去读执行记录。 */
export const mayChange = (item: Task | SubTask): boolean =>
  item.status !== 'cancelled' &&
  (OPEN.includes(item.status) || linkedPass(item) || awaitsReacceptance(item))

/** 新登记的用例在登记之后全部通过：改记新登记，状态不动。不适用返回 null。 */
function reaccept<T extends Task | SubTask>(
  item: T,
  verdict: Verdict,
  since: number,
  now: string
): T | null {
  const { acceptance } = item
  if (
    !acceptance ||
    verdict.kind !== 'passed' ||
    verdict.at <= Date.parse(acceptance.at) ||
    verdict.at < since ||
    !awaitsReacceptance(item)
  ) {
    return null
  }
  const entry = {
    at: now,
    by: OWNER_NAME,
    action: 'status' as const,
    from: item.status,
    to: item.status,
    note: '重新验收通过'
  }
  return {
    ...item,
    acceptedAs: { ref: acceptance.ref, products: [...acceptance.products], at: now },
    activity: [...item.activity, entry],
    updatedAt: now
  }
}

type Change = { to: TaskStatus; kind: ActivityLink['kind']; note: string }

const finishedLabel = (status: TaskStatus): string => (status === 'release' ? '待发布' : '已完成')

const failedNote = (ids: readonly string[]): string =>
  `验收未通过${ids.length > 0 ? `（${ids.join('、')}）` : ''}，自动退回进行中`

/** 一份自己的登记（子任务或父任务）对它的影响。passTo / passedAt 由调用方按层级给。 */
function ownChange(
  item: StatusItem,
  verdict: Verdict,
  registered: string,
  pass: { to: TaskStatus; at: number; allowed: boolean },
  since: number
): Change | null {
  const last = lastChange(item)
  // 与启用时间同一毫秒算启用后；与最后状态变更同一时刻不算新。
  const fresh = (at: number): boolean => at > changedAt(item) && at >= since
  if (verdict.kind === 'passed') {
    return pass.allowed && OPEN.includes(item.status) && fresh(pass.at)
      ? {
          to: pass.to,
          kind: 'passed',
          note: `验收用例全部通过，自动改为${finishedLabel(pass.to)}`
        }
      : null
  }
  if (verdict.kind === 'failed') {
    // 重新验收过的以后来记下的那份登记为准。
    const passed = item.acceptedAs ? registrationId(item.acceptedAs) : last?.link?.registered
    const reverts = item.status === 'review' || (linkedPass(item) && passed === registered)
    return reverts && fresh(verdict.at)
      ? { to: 'doing', kind: 'failed', note: failedNote(verdict.ids) }
      : null
  }
  return verdict.recoverable &&
    item.status === 'doing' &&
    last?.link?.kind === 'failed' &&
    last.link.registered === registered
    ? {
        to: 'review',
        kind: 'recovered',
        note: '失败的用例已消除，还有人工用例没标完，自动改回待验收'
      }
    : null
}

function apply<T extends Task | SubTask>(
  item: T,
  change: Change,
  registered: string,
  now: string
): T {
  const entry = {
    at: now,
    by: OWNER_NAME,
    action: 'status' as const,
    from: item.status,
    to: change.to,
    note: change.note,
    link: { kind: change.kind, registered }
  }
  const after = { ...item, status: change.to, activity: [...item.activity, entry], updatedAt: now }
  return stampAccepted(item.status, after, now)
}

/** 子任务最后一次变为已完成的时间。 */
const doneAt = (item: StatusItem): number =>
  item.status === 'done'
    ? Date.parse(findFromEnd(item, (entry) => isChange(entry) && entry.to === 'done')?.at ?? '') ||
      0
    : 0

/** 非主人回写的「待验收」：是交付，不是改回。 */
const isDelivery = (entry: Entry): boolean =>
  entry.action === 'status' && entry.to === 'review' && entry.by !== OWNER_NAME

/**
 * 没登记用例的父任务，子任务完成须晚于这个时间。末尾是交付回写时往前找：
 * 交付回写和联动写的完成都不算，主人改回、发版登记、连带退回仍然挡得住。
 */
function reopenedAt(task: Task): number {
  const last = lastChange(task)
  if (!last || !isDelivery(last)) {
    return changedAt(task)
  }
  const entry = findFromEnd(task, (e) => isChange(e) && !isDelivery(e) && e.link?.kind !== 'passed')
  return Date.parse(entry?.at ?? task.createdAt)
}

/**
 * 按结论改一条任务：先子任务后父任务。没有变化返回原对象。
 * verdicts 的键是登记所在的任务或子任务 id。
 */
export function linkTask(
  task: Task,
  verdicts: ReadonlyMap<string, Verdict>,
  since: number,
  now: string
): Task {
  // 父任务已取消：连子任务也不自动改。
  if (task.status === 'cancelled') {
    return task
  }
  let demotedSub = ''
  let changed = false
  const subtasks = (task.subtasks ?? []).map((sub) => {
    const own = sub.acceptance ? verdicts.get(sub.id) : undefined
    const renewed = own ? reaccept(sub, own, since, now) : null
    if (renewed) {
      changed = true
      return renewed
    }
    if (isClosed(sub.status) && !linkedPass(sub)) {
      return sub
    }
    const source = sub.acceptance ? sub : task
    const verdict = verdicts.get(source.id)
    if (!verdict || !source.acceptance) {
      return sub
    }
    const registered = registrationId(source.acceptance)
    let change: Change | null = null
    if (source === sub) {
      const pass = {
        to: 'done' as const,
        at: verdict.kind === 'passed' ? verdict.at : 0,
        allowed: true
      }
      change = ownChange(sub, verdict, registered, pass, since)
    } else if (
      // 借用父任务的登记：只把待验收改为已完成，失败时不动。
      verdict.kind === 'passed' &&
      sub.status === 'review' &&
      verdict.at > changedAt(sub) &&
      verdict.at >= since
    ) {
      change = { to: 'done', kind: 'passed', note: '验收用例全部通过，自动改为已完成' }
    }
    if (!change) {
      return sub
    }
    changed = true
    if (isFinished(sub.status)) {
      demotedSub = sub.key
    }
    const applied = apply(sub, change, registered, now)
    if (change.to !== 'done') {
      return applied
    }
    const counts = verdict.kind === 'passed' ? verdict.cases : undefined
    return withNotice(applied, {
      registration: source.acceptance,
      cases: { auto: 0, manual: 0, ...counts, borrowed: source !== sub },
      parentBot: task.assignee
    })
  })

  let next: Task = changed ? { ...task, subtasks, updatedAt: now } : task
  const { acceptance } = task
  const registered = acceptance ? registrationId(acceptance) : ''
  const verdict = acceptance ? verdicts.get(task.id) : undefined
  const ready =
    subtasks.length === 0 ||
    (subtasks.every((sub) => isClosed(sub.status)) && subtasks.some((sub) => sub.status === 'done'))
  const to = task.needsRelease ? ('release' as const) : ('done' as const)
  let change: Change | null = null
  if (verdict) {
    const at = verdict.kind === 'passed' ? Math.max(verdict.at, ...subtasks.map(doneAt)) : 0
    change = ownChange(next, verdict, registered, { to, at, allowed: ready }, since)
  } else if (!acceptance && subtasks.length > 0 && ready && OPEN.includes(next.status)) {
    // 没登记用例的父任务只看子任务；早于父任务最后状态变更的完成不算，免得覆盖手动改回。
    const at = Math.max(...subtasks.map(doneAt))
    if (at > reopenedAt(next) && at >= since) {
      change = { to, kind: 'passed', note: `子任务已全部完成，自动改为${finishedLabel(to)}` }
    }
  }
  if (change) {
    next = apply(next, change, registered, now)
  } else if (verdict) {
    next = reaccept(next, verdict, since, now) ?? next
  }
  // 子任务从联动完成退回后，联动完成的父任务也不再满足条件。
  if (demotedSub !== '' && linkedPass(next)) {
    const note = `子任务 ${demotedSub} 验收未通过，自动退回进行中`
    next = apply(next, { to: 'doing', kind: 'failed', note }, registered, now)
  }
  return next
}
