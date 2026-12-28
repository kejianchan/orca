// 面板显示用的纯函数与文案常量。
import {
  STATUS_LABELS,
  TASK_STATUSES,
  isClosed,
  type SubTask,
  type Task,
  type TaskStatus
} from './domain/task-model'
import type { DispatchState } from './protocol'

export const STATUS_DOT: Record<TaskStatus, string> = {
  todo: '⚪',
  doing: '🔵',
  review: '🟡',
  release: '🟣',
  done: '🟢',
  cancelled: '⚫'
}
export const STATUS_DOT_OPTIONS = TASK_STATUSES.map((s) => ({
  value: s,
  label: `${STATUS_DOT[s]} ${STATUS_LABELS[s]}`
}))

export const DISPATCH_LABELS: Record<
  DispatchState,
  { dot: string; label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }
> = {
  accepted: { dot: '🟢', label: '已完成', tone: 'success' },
  done: { dot: '🟢', label: '已结束', tone: 'success' },
  handed_on: { dot: '⚪', label: '已转交', tone: 'neutral' },
  review: { dot: '🟡', label: '待你验收', tone: 'warning' },
  reply: { dot: '🟡', label: '等你回复', tone: 'warning' },
  failed: { dot: '🔴', label: '失败', tone: 'danger' },
  running: { dot: '🔵', label: '进行中', tone: 'info' },
  unknown: { dot: '⚪', label: '状态未知', tone: 'neutral' }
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

const SUBTASK_ORDER: Record<TaskStatus, number> = {
  doing: 0,
  review: 1,
  release: 2,
  todo: 3,
  done: 4,
  cancelled: 5
}
const subtaskSeq = (sub: SubTask): number => Number(sub.key.slice(sub.key.lastIndexOf('.') + 1))

/** 子任务清单的显示顺序：先按状态，同一状态按编号。 */
export function sortSubtasks(subtasks: readonly SubTask[]): SubTask[] {
  return [...subtasks].sort(
    (a, b) => SUBTASK_ORDER[a.status] - SUBTASK_ORDER[b.status] || subtaskSeq(a) - subtaskSeq(b)
  )
}

/** 用户目录一律显示为 `~`。 */
export function hideHome(value: string): string {
  return value.replace(/(?:\/Users|\/home|\b[A-Za-z]:\\Users)[/\\][^/\\\s'"]+/g, '~')
}

/** 每项 `仓库=40位SHA` -> `仓库@7位`。 */
export function shortProducts(products: string[]): string {
  return products
    .map((product) => {
      const [repo, sha = ''] = product.split('=')
      return `${repo}@${sha.slice(0, 7)}`
    })
    .join(' · ')
}

/** `仓库@SHA:cases/名` 里的 7 位提交号。 */
export function shortRefSha(ref: string): string {
  return (ref.split('@')[1] ?? '').slice(0, 7)
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

/**
 * 只把开头的用户目录换成 `~`（文字里提到的路径也算开头）；
 * 用于还要交回后台的值，网址和 /Volumes/…/Users 之类的路径不能被改坏。
 */
export function tildePath(value: string): string {
  return value.replace(/(^|[\s「（：，])(?:\/Users|\/home)\/(?!Shared\b)[^/\s'"]+/g, '$1~')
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

/** ISO 时间 -> 本机 `MM-DD HH:mm`。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
