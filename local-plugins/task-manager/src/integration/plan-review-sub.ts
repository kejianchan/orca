// 确认、打回共用：取主人看到的那个子任务，改写它和它的操作记录。
import { reviewOf } from '../domain/plan-review'
import { findSubtask } from '../domain/subtask-rules'
import {
  OWNER_NAME,
  isClosed,
  type PlanReview,
  type ReviewMark,
  type SubTask,
  type Task
} from '../domain/task-model'
import { fail } from '../worker-shared'
import { planVersion } from './plan-review-files'

export type Target = { taskId: string; subId: string }

export const stale = (): Error => fail('stale', '方案刚有改动，请刷新后再看')

export function subOf(task: Task, subId: string): SubTask {
  const sub = findSubtask(task, subId)
  if (!sub) {
    throw fail('not_found', '找不到这条子任务，可能已被删除')
  }
  return sub
}

export function openSub(task: Task, subId: string): SubTask {
  const sub = subOf(task, subId)
  if (isClosed(task.status) || isClosed(sub.status)) {
    throw fail('closed', '任务或子任务已完成或已取消')
  }
  return sub
}

/** 主人看到的那份还在、且在等确认。 */
export function awaiting(task: Task, subId: string, version: string): [SubTask, PlanReview] {
  const sub = openSub(task, subId)
  if (planVersion(sub) !== version) {
    throw stale()
  }
  const review = reviewOf(sub)
  if (review?.state !== 'submitted') {
    throw fail('not_submitted', '方案不在待确认状态')
  }
  return [sub, review]
}

export const botOf = (task: Task, sub: SubTask): string | null => sub.assignee ?? task.assignee

export const put = (task: Task, sub: SubTask, at: string): Task => ({
  ...task,
  subtasks: task.subtasks?.map((item) => (item.id === sub.id ? { ...sub, updatedAt: at } : item)),
  updatedAt: at
})

/** 记一条操作记录；不改阶段，to 不能为 null（旧版会把数据判为损坏）。 */
export const marked = (sub: SubTask, at: string, review: ReviewMark): SubTask['activity'] => [
  ...sub.activity,
  {
    at,
    by: OWNER_NAME,
    action: 'progress',
    from: sub.stage,
    to: sub.stage ?? 'plan',
    note: '',
    review
  }
]
