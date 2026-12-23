// 删除规则：只有还没开始的能删。面板与后台共用；bin/task-gate.mjs 有同样的判定与文案（改这里时必须同步改那边）。
import type { SubTask, Task, TaskStatus } from './task-model'

const STARTED = '已开始的任务不能删除，请改为已取消'
const CANCELLED = '已取消的任务保留记录，不能删除'

function statusRefusal(status: TaskStatus): string | null {
  if (status === 'todo') {
    return null
  }
  return status === 'cancelled' ? CANCELLED : STARTED
}

/** 能删返回 null，否则返回原因。 */
export function subtaskDeleteRefusal(sub: SubTask): string | null {
  return statusRefusal(sub.status)
}

/** 能删返回 null，否则返回原因。 */
export function taskDeleteRefusal(task: Task): string | null {
  const own = statusRefusal(task.status)
  if (own) {
    return own
  }
  // 连带删除会丢掉已开始子任务的记录。
  const started = (task.subtasks ?? []).filter((sub) => sub.status !== 'todo')
  return started.length === 0
    ? null
    : `有子任务已开始或已取消（${started.map((sub) => sub.key).join('、')}），不能删除`
}
