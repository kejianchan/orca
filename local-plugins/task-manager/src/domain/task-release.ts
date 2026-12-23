// 发版登记。纯函数。
import { OWNER_NAME, type Task } from './task-model'

/** 主人登记已发版：只看状态是不是「待发布」，不再检查子任务和用例。 */
export function applyRelease(
  task: Task,
  now: string
): { ok: true; task: Task } | { ok: false; message: string } {
  if (task.status !== 'release') {
    return { ok: false, message: '任务不在「待发布」状态，可能已经登记过发版' }
  }
  const entry = { at: now, by: OWNER_NAME, action: 'status' as const, note: '已登记发版' }
  return {
    ok: true,
    task: {
      ...task,
      status: 'done',
      activity: [...task.activity, { ...entry, from: 'release', to: 'done' }],
      updatedAt: now
    }
  }
}
