// 面板里改状态的入口：需要先确认的先问；改成已取消的接着列还在跑的会话。
import { read } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { Task, TaskStatus } from './domain/task-model'
import { reloadCancelled, watchCancelled } from './panel-cancelled-state'
import { askReleaseSkip, needsSkipConfirm } from './panel-release-skip'
import { changeStatus, changeSubStatus, tasksAtom } from './panel-state'

export async function requestStatus(task: Task, status: TaskStatus): Promise<void> {
  if (needsSkipConfirm(task, status)) {
    askReleaseSkip(task)
    return
  }
  await changeStatus(task.id, status)
  if (read(tasksAtom).find((t) => t.id === task.id)?.status === 'cancelled') {
    watchCancelled(task.id, null)
  } else {
    void reloadCancelled(task.id)
  }
}

export async function requestSubStatus(
  taskId: string,
  subId: string,
  status: TaskStatus
): Promise<void> {
  await changeSubStatus(taskId, subId, status)
  const task = read(tasksAtom).find((t) => t.id === taskId)
  if (task && findSubtask(task, subId)?.status === 'cancelled') {
    watchCancelled(taskId, subId)
  } else {
    void reloadCancelled(subId)
  }
}
