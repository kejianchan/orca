// 任务与子任务记录页的合并显示：只改怎么显示，不动 tasks.json。
import {
  STAGE_LABELS,
  STATUS_LABELS,
  isSubStage,
  isTaskStatus,
  type ActivityEntry,
  type PassNotice,
  type PlanReview,
  type ReviewMark,
  type SubActivity
} from './domain/task-model'
import { noticeStateOf } from './domain/plan-review'
import { formatDateTime, hideHome } from './panel-format'
import { noticeLine } from './panel-plan-review-state'

/** 相邻两条状态修改间隔不超过它才合并。 */
export const MERGE_GAP_MS = 30 * 60 * 1000

export type RecordLine = { key: string; time: string; text: string }

const statusName = (value: string | null): string =>
  value === null ? '无' : isTaskStatus(value) ? STATUS_LABELS[value] : value

const stageName = (value: string | null): string =>
  isSubStage(value) ? STAGE_LABELS[value] : value || '无'

type Entry = ActivityEntry | SubActivity

function mergeable(previous: Entry, next: Entry): boolean {
  return (
    previous.action === 'status' &&
    next.action === 'status' &&
    previous.by === next.by &&
    !previous.note &&
    !next.note &&
    Math.abs(Date.parse(next.at) - Date.parse(previous.at)) <= MERGE_GAP_MS
  )
}

/** 同一分钟只写一个时间；同一天结束只写时分，跨天写完整。 */
function timeRange(from: string, to: string): string {
  const start = formatDateTime(from)
  const end = formatDateTime(to)
  if (start === end) {
    return start
  }
  return `${start}–${start.slice(0, 5) === end.slice(0, 5) ? end.slice(6) : end}`
}

/** 「已通知 X」「发给 X」后面的去向说明；home 是旧记录。 */
function whereText({ detour, home }: Pick<PassNotice, 'detour' | 'home'>): string {
  if (detour) {
    return `，${detour}`
  }
  if (!home) {
    return ''
  }
  return `，发到主会话：${home === 'gone' ? '原会话已关闭或删除' : '没有当初指派的会话'}`
}

const reviewMarkOf = (entry: Entry): ReviewMark | undefined =>
  'review' in entry ? entry.review : undefined

/** 提交、确认、打回方案；多行意见合成一行。 */
function reviewText({ kind, reason = '', bot }: ReviewMark, note: string): string {
  switch (kind) {
    case 'submit':
      return `提交方案，等主人确认${note ? `（${note}）` : ''}`
    case 'reject':
      return `打回方案：${reason
        .split(/\s*\n\s*/)
        .join(' ')
        .trim()}（发给 ${bot}）`
    case 'approve':
      return '确认方案'
  }
}

function changeText(entry: Entry): string {
  const review = reviewMarkOf(entry)
  if (review) {
    return reviewText(review, entry.note)
  }
  if (entry.action === 'create') {
    return '添加子任务'
  }
  if (entry.action === 'progress') {
    if ((entry.from ?? '') === entry.to) {
      return '更新进展'
    }
    const to = stageName(entry.to)
    return entry.from ? `阶段 ${stageName(entry.from)} → ${to}` : `阶段 ${to}`
  }
  if (entry.action === 'status') {
    // 状态没动的记录（重新验收通过）只写说明。
    if (entry.from === entry.to) {
      return entry.note
    }
    return `状态 ${statusName(entry.from)} → ${statusName(entry.to)}`
  }
  if (entry.sendBack) {
    const where = whereText(entry.sendBack)
    return `打回修复：${entry.sendBack.caseIds.join('、')}（发给 ${entry.to}${where}）`
  }
  return entry.from === null ? `指派 ${entry.to}` : `指派 ${entry.from} → ${entry.to}`
}

/** 验收通过通知的结果，接在那条「改为已完成」后面；待发、正在发不写。 */
function noticeText(notice: PassNotice): string {
  const { state, bot, reason } = notice
  switch (state) {
    case 'sent':
      return `已通知 ${bot}${whereText(notice)}`
    case 'failed':
      return `通知 ${bot} 没发出去：${reason}，稍后自动重试`
    case 'unsure':
      return `通知 ${bot} 结果不确定，不再重发`
    case 'none':
      return '没有负责人，没有通知'
    case 'void':
      // 作废的不会再重试；没试过的什么也不写。
      return reason ? `通知 ${bot} 没发出去：${reason}` : ''
    case 'pending':
    case 'sending':
    default:
      return ''
  }
}

/** 入参按写入先后，返回最新写入的在最前。 */
export function recordLines(
  activity: readonly Entry[],
  approved?: PlanReview['approved']
): RecordLine[] {
  // from / to 是组内最早和最晚的时间，写入顺序不一定按时间。
  const groups: {
    index: number
    from: string
    to: string
    last: Entry
    count: number
  }[] = []
  activity.forEach((entry, index) => {
    const group = groups[0]
    if (group && mergeable(group.last, entry)) {
      group.last = entry
      if (Date.parse(entry.at) < Date.parse(group.from)) {
        group.from = entry.at
      }
      if (Date.parse(entry.at) > Date.parse(group.to)) {
        group.to = entry.at
      }
      group.count += 1
    } else {
      groups.unshift({ index, from: entry.at, to: entry.at, last: entry, count: 1 })
    }
  })
  return groups.map(({ index, from, to, last, count }) => {
    const change =
      count > 1
        ? `状态切换 ${count} 次，最后为「${statusName(last.to)}」`
        : // 打回条目和状态没动的状态记录，note 与正文重复。
          `${changeText(last)}${last.note && !last.sendBack && !reviewMarkOf(last) && !(last.action === 'status' && last.from === last.to) ? `（${last.note}）` : ''}`
    let notice = 'notice' in last && last.notice ? noticeText(last.notice) : ''
    if (approved && reviewMarkOf(last)?.kind === 'approve' && last.at === approved.at) {
      const state = noticeStateOf(approved.notice, Date.now())
      notice = hideHome(noticeLine({ ...approved.notice, state }))
    }
    return {
      key: String(index),
      time: timeRange(from, to),
      text: `${last.by} · ${change}${notice && ` · ${notice}`}`
    }
  })
}
