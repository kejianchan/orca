// 任务模型：类型、常量与中文名。纯 TS，不依赖 Node / Orca。

export type TaskPriority = 'high' | 'medium' | 'low'
export type TaskStatus = 'todo' | 'doing' | 'review' | 'done' | 'cancelled'
/** 对齐 Linear `state.type` 的状态分类。 */
export type StateCategory = 'unstarted' | 'started' | 'completed' | 'canceled'

/** 一次指派：发给了哪个 Bot、什么时候。 */
export type AssignRecord = { bot: string; at: string }

/** 操作记录的动作类型：assign 指派；status 改状态。 */
export type ActivityAction = 'assign' | 'status'

/** 一条操作记录。status：from/to 是状态值（todo…）；assign：from 是原负责 Bot（无则 null），to 是新 Bot。 */
export type ActivityEntry = {
  at: string
  /** 操作人：面板操作记「主人」，回写命令记 Bot 名或「命令行」。 */
  by: string
  action: ActivityAction
  from: string | null
  to: string
  note: string
}

export type Task = {
  id: string
  /** 人类可读编号 T-1、T-2…，删除不回收。 */
  key: string
  title: string
  source: string
  description: string
  priority: TaskPriority
  status: TaskStatus
  /** YYYY-MM-DD 或 null。 */
  planDate: string | null
  dueDate: string | null
  /** 第一期不在界面编辑，预留。 */
  labels: string[]
  /** 当前指派的 Bot 名；未指派为 null。 */
  assignee: string | null
  /** 历次指派，按时间先后追加；重新指派保留历史。 */
  assignHistory: AssignRecord[]
  /** 操作记录（指派、改状态），按时间先后追加。 */
  activity: ActivityEntry[]
  createdAt: string
  updatedAt: string
}

/** 新建 / 编辑时可填的字段。 */
export type TaskInput = {
  title: string
  source?: string
  description?: string
  priority?: TaskPriority
  status?: TaskStatus
  planDate?: string | null
  dueDate?: string | null
}

export type TaskFile = {
  schemaVersion: number
  nextSeq: number
  tasks: Task[]
}

export const SCHEMA_VERSION = 2

export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'review', 'done', 'cancelled']
export const TASK_PRIORITIES: readonly TaskPriority[] = ['high', 'medium', 'low']

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '待处理',
  doing: '进行中',
  review: '待验收',
  done: '已完成',
  cancelled: '已取消'
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低'
}

export const STATUS_CATEGORY: Record<TaskStatus, StateCategory> = {
  todo: 'unstarted',
  doing: 'started',
  review: 'started',
  done: 'completed',
  cancelled: 'canceled'
}

/** 面板操作时记入操作记录的操作人。 */
export const OWNER_NAME = '主人'

export const LIMITS = { title: 200, source: 50, description: 5000, note: 500, actor: 50 } as const

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && TASK_STATUSES.some((status) => status === value)
}

export function isTaskPriority(value: unknown): value is TaskPriority {
  return typeof value === 'string' && TASK_PRIORITIES.some((priority) => priority === value)
}

/** 「已完成 / 已取消」：不再计逾期，也不算「未完成」。 */
export function isClosed(status: TaskStatus): boolean {
  const category = STATUS_CATEGORY[status]
  return category === 'completed' || category === 'canceled'
}

export function emptyTaskFile(): TaskFile {
  return { schemaVersion: SCHEMA_VERSION, nextSeq: 1, tasks: [] }
}
