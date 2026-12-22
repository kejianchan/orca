// 把本地 Task 映射成任务页通用 issue 形状（参照 LinearIssue / JiraIssue）。
// 上游 taskSources 开放后，只需按最终字段名在这里微调。纯函数。
import {
  STATUS_CATEGORY,
  STATUS_LABELS,
  type StateCategory,
  type Task,
  type TaskPriority
} from './task-model'

export type TaskSourceItem = {
  id: string
  /** Linear identifier / Jira key。 */
  identifier: string
  key: string
  title: string
  /** Markdown。 */
  description: string
  state: { id: string; name: string; type: StateCategory }
  /** Jira 风格的状态名。 */
  status: string
  /** Linear 数值优先级：2 高 / 3 中 / 4 低。 */
  priority: number
  /** Jira 风格的优先级名称。 */
  priorityName: 'High' | 'Medium' | 'Low'
  reporter: { displayName: string } | null
  /** 负责人：指派的 Bot（Linear `assignee { displayName }` / Jira 同名字段）。 */
  assignee: { displayName: string } | null
  dueDate: string | null
  labels: string[]
  createdAt: string
  updatedAt: string
  /** 本地任务无外链。 */
  url: null
  /** 任务页暂无的字段放这里。 */
  metadata: { startDate: string | null }
}

const LINEAR_PRIORITY: Record<TaskPriority, number> = { high: 2, medium: 3, low: 4 }
const JIRA_PRIORITY: Record<TaskPriority, TaskSourceItem['priorityName']> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low'
}

export function toTaskSourceItem(task: Task): TaskSourceItem {
  const name = STATUS_LABELS[task.status]
  return {
    id: task.id,
    identifier: task.key,
    key: task.key,
    title: task.title,
    description: task.description,
    state: { id: task.status, name, type: STATUS_CATEGORY[task.status] },
    status: name,
    priority: LINEAR_PRIORITY[task.priority],
    priorityName: JIRA_PRIORITY[task.priority],
    reporter: task.source ? { displayName: task.source } : null,
    assignee: task.assignee ? { displayName: task.assignee } : null,
    dueDate: task.dueDate,
    labels: [...task.labels],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    url: null,
    metadata: { startDate: task.planDate }
  }
}
