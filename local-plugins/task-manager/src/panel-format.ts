// 面板显示用的纯函数与文案常量。
import {
  STATUS_LABELS,
  TASK_STATUSES,
  isClosed,
  type Task,
  type TaskStatus
} from './domain/task-model'
import type { DispatchState } from './protocol'

export const STATUS_DOT: Record<TaskStatus, string> = {
  todo: '⚪',
  doing: '🔵',
  review: '🟡',
  done: '🟢',
  cancelled: '⚫'
}
export const STATUS_DOT_OPTIONS = TASK_STATUSES.map((s) => ({
  value: s,
  label: `${STATUS_DOT[s]} ${STATUS_LABELS[s]}`
}))

export const DISPATCH_LABELS: Record<DispatchState, { dot: string; label: string }> = {
  accepted: { dot: '🟢', label: '已完成' },
  done: { dot: '🟢', label: '已结束' },
  handed_on: { dot: '⚪', label: '已转交' },
  review: { dot: '🟡', label: '待你验收' },
  reply: { dot: '🟡', label: '等你回复' },
  failed: { dot: '🔴', label: '失败' },
  running: { dot: '🔵', label: '进行中' },
  unknown: { dot: '⚪', label: '状态未知' }
}

/** 完成数按未取消的子任务算。 */
export function subtaskCounts(task: Task): {
  done: number
  total: number
  review: number
  open: number
} {
  const live = (task.subtasks ?? []).filter((sub) => sub.status !== 'cancelled')
  return {
    done: live.filter((sub) => sub.status === 'done').length,
    total: live.length,
    review: live.filter((sub) => sub.status === 'review').length,
    open: live.filter((sub) => !isClosed(sub.status)).length
  }
}

/** 用户目录一律显示为 `~`。 */
export function hideHome(value: string): string {
  return value.replace(/(?:\/Users|\/home|\b[A-Za-z]:\\Users)[/\\][^/\\\s'"]+/g, '~')
}

/** 长路径只留开头和文件名。 */
export function shortPath(path: string): string {
  const parts = hideHome(path).split('/')
  return parts.length > 3 ? `${parts[0]}/…/${parts.at(-1)}` : parts.join('/')
}

const AGO_UNITS: Record<string, string> = { m: '分钟', h: '小时', d: '天' }

/** Orca 给的是英文相对时间；认不出的原样显示。 */
export function activityAge(raw: string): string {
  if (raw === 'just now') {
    return '刚刚有活动'
  }
  const match = /^(\d+)([mhd]) ago$/.exec(raw)
  return match ? `${match[1]} ${AGO_UNITS[match[2]]}前有活动` : raw
}

/** ISO 时间 -> 本机 `HH:mm`。 */
export function formatClock(iso: string): string {
  const date = new Date(iso)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return Number.isNaN(date.getTime()) ? iso : `${pad(date.getHours())}:${pad(date.getMinutes())}`
}
