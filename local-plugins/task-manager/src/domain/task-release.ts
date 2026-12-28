// 发版登记。纯函数。
import { stampAccepted } from './registration-change'
import { OWNER_NAME, type Task } from './task-model'

/** 已发布 = 已完成，且需要发版或最后一次状态变更是发版登记（后者防止改掉「需要发版」绕过）。与 bin/task-gate.mjs 一致。 */
export function isReleased(task: Task): boolean {
  if (task.status !== 'done') {
    return false
  }
  if (task.needsRelease) {
    return true
  }
  // 指派的自动开工只会改成进行中，之后要到已完成必有一条 status 记录。
  const statusLog = task.activity.filter(
    (entry) => entry.action === 'status' && entry.from !== entry.to
  )
  const last = statusLog.at(-1)
  return last?.from === 'release' && last.to === 'done'
}

/** 主人登记已发版：只看状态是不是「待发布」，不再检查子任务和用例。 */
export function applyRelease(
  task: Task,
  now: string
): { ok: true; task: Task } | { ok: false; message: string } {
  if (task.status !== 'release') {
    return { ok: false, message: '任务不在「待发布」状态，可能已经登记过发版' }
  }
  const entry = { at: now, by: OWNER_NAME, action: 'status' as const, note: '已登记发版' }
  const released: Task = {
    ...task,
    status: 'done',
    activity: [...task.activity, { ...entry, from: 'release', to: 'done' }],
    updatedAt: now
  }
  return { ok: true, task: stampAccepted('release', released, now) }
}
