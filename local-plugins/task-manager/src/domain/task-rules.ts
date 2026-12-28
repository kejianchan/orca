// 业务规则：校验、新建 / 更新、逾期、筛选、排序。纯函数，不依赖 Node / Orca。
import {
  LIMITS,
  OWNER_NAME,
  PRIORITY_LABELS,
  isClosed,
  isTaskPriority,
  isTaskStatus,
  singleLine,
  taskAssignees,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus
} from './task-model'
import { dayNumber, isValidDate } from './task-date'
import { isFinished, stampAccepted } from './registration-change'

export { formatLocalDate, isValidDate } from './task-date'

export type ValidationResult = { ok: true; value: NormalizedInput } | { ok: false; message: string }

export type NormalizedInput = {
  title: string
  source: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  planDate: string | null
  dueDate: string | null
  /** 没填就不带这个字段：旧任务改别的内容时不凭空多出一项。 */
  needsRelease?: boolean
}

export type StatusFilter = 'all' | 'open' | TaskStatus
export type PriorityFilter = 'all' | TaskPriority
export type SortKey = 'due' | 'priority' | 'updated'

/** 指派筛选：全部 / 未指派 / 某个 Bot（用 assigneeFilterOf(bot) 生成）。 */
export type AssigneeFilter = 'all' | 'unassigned' | `bot:${string}`

export type TaskFilter = {
  status: StatusFilter
  priority: PriorityFilter
  keyword: string
  /** 不传等同 'all'。 */
  assignee?: AssigneeFilter
}

export function assigneeFilterOf(bot: string): AssigneeFilter {
  return `bot:${bot}`
}

export type DueState = 'overdue' | 'today' | null

function normalizeDate(raw: unknown, label: string): { value: string | null } | { error: string } {
  if (raw === undefined || raw === null) {
    return { value: null }
  }
  if (typeof raw !== 'string') {
    return { error: `${label}格式不对，请填 YYYY-MM-DD` }
  }
  const text = raw.trim()
  if (text === '') {
    return { value: null }
  }
  if (!isValidDate(text)) {
    return { error: `${label}格式不对，请填 YYYY-MM-DD（如 2026-12-25）` }
  }
  return { value: text }
}

function text(raw: unknown): string {
  return typeof raw === 'string' ? raw : ''
}

/** 校验并规整输入；失败返回中文提示，不抛错。 */
export function validateInput(input: Partial<TaskInput> | null | undefined): ValidationResult {
  const data = input ?? {}
  const title = singleLine(text(data.title)).trim()
  if (title === '') {
    return { ok: false, message: '请填写标题' }
  }
  if (title.length > LIMITS.title) {
    return { ok: false, message: `标题不能超过 ${LIMITS.title} 字` }
  }
  const source = text(data.source).trim()
  if (source.length > LIMITS.source) {
    return { ok: false, message: `来源不能超过 ${LIMITS.source} 字` }
  }
  const description = text(data.description)
  if (description.length > LIMITS.description) {
    return { ok: false, message: `描述不能超过 ${LIMITS.description} 字` }
  }
  const priority = data.priority ?? 'medium'
  if (!isTaskPriority(priority)) {
    return { ok: false, message: '优先级只能是 高 / 中 / 低' }
  }
  const status = data.status ?? 'todo'
  if (!isTaskStatus(status)) {
    return { ok: false, message: '状态不正确' }
  }
  const { needsRelease } = data
  if (needsRelease !== undefined && typeof needsRelease !== 'boolean') {
    return { ok: false, message: '是否需要发版只能是 需要 / 不需要' }
  }
  const plan = normalizeDate(data.planDate, '计划日期')
  if ('error' in plan) {
    return { ok: false, message: plan.error }
  }
  const due = normalizeDate(data.dueDate, '截止日期')
  if ('error' in due) {
    return { ok: false, message: due.error }
  }
  if (plan.value && due.value && plan.value > due.value) {
    return { ok: false, message: '计划日期不能晚于截止日期' }
  }
  return {
    ok: true,
    value: {
      title,
      source,
      description,
      priority,
      status,
      planDate: plan.value,
      dueDate: due.value,
      ...(needsRelease === undefined ? {} : { needsRelease })
    }
  }
}

export function taskKey(seq: number): string {
  return `T-${seq}`
}

/** 从 key 取序号；非法返回 0。 */
export function keySeq(key: string): number {
  const match = /^T-(\d+)$/.exec(key)
  return match ? Number(match[1]) : 0
}

export function createTask(
  value: NormalizedInput,
  context: { id: string; seq: number; now: string }
): Task {
  return {
    id: context.id,
    key: taskKey(context.seq),
    ...value,
    labels: [],
    assignee: null,
    assignHistory: [],
    activity: [],
    ...(isFinished(value.status) ? { acceptedAs: null } : {}),
    createdAt: context.now,
    updatedAt: context.now
  }
}

export function toInput(task: Task): TaskInput {
  return {
    title: task.title,
    source: task.source,
    description: task.description,
    priority: task.priority,
    status: task.status,
    planDate: task.planDate,
    dueDate: task.dueDate,
    ...(task.needsRelease === undefined ? {} : { needsRelease: task.needsRelease })
  }
}

/** 合并补丁并校验；createdAt、key、id 不变，updatedAt 刷新；状态有变化时追加一条操作记录（操作人默认「主人」）。 */
export function applyPatch(
  task: Task,
  patch: Partial<TaskInput>,
  now: string,
  actor: string = OWNER_NAME
): { ok: true; task: Task } | { ok: false; message: string } {
  const merged: Partial<TaskInput> = { ...toInput(task) }
  for (const [name, value] of Object.entries(patch ?? {})) {
    if (value !== undefined) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: name comes from Object.entries(patch), which only yields TaskInput keys; the value is validated right after by validateInput.
      ;(merged as Record<string, unknown>)[name] = value
    }
  }
  const result = validateInput(merged)
  if (!result.ok) {
    return result
  }
  const next: Task = { ...task, ...result.value, updatedAt: now }
  if (next.status !== task.status) {
    // 需要发版的任务没经过「待发布」就完成：面板已确认过，记录里写明。
    const skipped =
      actor === OWNER_NAME &&
      next.needsRelease === true &&
      next.status === 'done' &&
      task.status !== 'release'
    const note = skipped ? '未登记发版' : ''
    next.activity = [
      ...task.activity,
      { at: now, by: actor, action: 'status', from: task.status, to: next.status, note }
    ]
  }
  return { ok: true, task: stampAccepted(task.status, next, now) }
}

/** 指派成功后的任务：记 assignee、追加历史与一条 assign 操作记录；仅「待处理」自动转「进行中」（写进该记录的 note）。 */
export function applyAssign(
  task: Task,
  bot: string,
  now: string,
  actor: string = OWNER_NAME,
  chatId?: string
): Task {
  const started = task.status === 'todo'
  return {
    ...task,
    status: started ? 'doing' : task.status,
    assignee: bot,
    assignHistory: [...task.assignHistory, { bot, at: now, ...(chatId ? { chatId } : {}) }],
    activity: [
      ...task.activity,
      {
        at: now,
        by: actor,
        action: 'assign',
        from: task.assignee,
        to: bot,
        note: started ? '状态由「待处理」自动转为「进行中」' : ''
      }
    ],
    updatedAt: now
  }
}

/** 逾期天数：截止日 < 今天且未关闭才有值（>=1），否则 0。 */
export function overdueDays(task: Task, today: string): number {
  if (!task.dueDate || isClosed(task.status) || task.dueDate >= today) {
    return 0
  }
  return dayNumber(today) - dayNumber(task.dueDate)
}

export function dueState(task: Task, today: string): DueState {
  if (!task.dueDate || isClosed(task.status)) {
    return null
  }
  if (task.dueDate < today) {
    return 'overdue'
  }
  return task.dueDate === today ? 'today' : null
}

export function matchesFilter(task: Task, filter: TaskFilter): boolean {
  if (filter.status === 'open') {
    if (isClosed(task.status)) {
      return false
    }
  } else if (filter.status !== 'all' && task.status !== filter.status) {
    return false
  }
  if (filter.priority !== 'all' && task.priority !== filter.priority) {
    return false
  }
  const assignee = filter.assignee ?? 'all'
  if (assignee !== 'all') {
    // 父任务或任一子任务指派给该 Bot 都算命中；「未指派」要求全都没有指派。
    const bots = taskAssignees(task)
    if (assignee === 'unassigned' ? bots.length > 0 : !bots.includes(assignee.slice(4))) {
      return false
    }
  }
  const keyword = filter.keyword.trim().toLowerCase()
  if (keyword !== '') {
    return task.title.toLowerCase().includes(keyword) || task.source.toLowerCase().includes(keyword)
  }
  return true
}

export function filterTasks(tasks: readonly Task[], filter: TaskFilter): Task[] {
  return tasks.filter((task) => matchesFilter(task, filter))
}

const PRIORITY_RANK: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }

function compareDue(a: Task, b: Task): number {
  if (a.dueDate === b.dueDate) {
    return 0
  }
  if (a.dueDate === null) {
    return 1
  }
  if (b.dueDate === null) {
    return -1
  }
  return a.dueDate < b.dueDate ? -1 : 1
}

/** 返回新数组；同序时按编号升序，结果稳定。 */
export function sortTasks(tasks: readonly Task[], sort: SortKey): Task[] {
  const copy = [...tasks]
  copy.sort((a, b) => {
    let result = 0
    if (sort === 'due') {
      result = compareDue(a, b) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
    } else if (sort === 'priority') {
      result = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || compareDue(a, b)
    } else {
      result = a.updatedAt === b.updatedAt ? 0 : a.updatedAt < b.updatedAt ? 1 : -1
    }
    return result || keySeq(a.key) - keySeq(b.key)
  })
  return copy
}

export function countDue(
  tasks: readonly Task[],
  today: string
): { overdue: number; today: number } {
  let overdue = 0
  let dueToday = 0
  for (const task of tasks) {
    const state = dueState(task, today)
    if (state === 'overdue') {
      overdue += 1
    } else if (state === 'today') {
      dueToday += 1
    }
  }
  return { overdue, today: dueToday }
}

export function priorityLabel(priority: TaskPriority): string {
  return PRIORITY_LABELS[priority]
}
