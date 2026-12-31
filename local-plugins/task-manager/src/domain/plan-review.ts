// 方案确认的派生状态：面板与后台共用。纯函数，不依赖 node；基础规则在 bin/task-plan-review.mjs。
import { GATED_STAGES, canDevelop, isLegacy, reviewOf } from '../../bin/task-plan-review.mjs'
import { isClosed, type PlanNotice, type SubTask, type Task } from './task-model'

export {
  canDevelop,
  isLegacy,
  isPrototype,
  isWebPage,
  reviewOf
} from '../../bin/task-plan-review.mjs'

/** 「正在通知」超过这么久没结果，按不确定处理，允许重新通知。 */
export const NOTICE_STALE_MS = 2 * 60_000
export const REJECT_REASON_MAX = 2000

export type PlanState = 'unsubmitted' | 'submitted' | 'rejected' | 'approved' | 'legacy'

export function planStateOf(sub: SubTask, since: string | null): PlanState {
  const state = reviewOf(sub)?.state
  if (state === 'approved') {
    return 'approved'
  }
  if (isLegacy(sub, since)) {
    return 'legacy'
  }
  return state === 'submitted' || state === 'rejected' ? state : 'unsubmitted'
}

/** 没确认却已经是开发、测试或审查（直接改了数据文件，或用了旧命令）。 */
export const isViolation = (sub: SubTask, since: string | null): boolean =>
  !isClosed(sub.status) &&
  sub.stage !== null &&
  GATED_STAGES.includes(sub.stage) &&
  !canDevelop(sub, since)

/** 这条任务下等主人确认的子任务；已关闭的任务和子任务不计。 */
export const pendingSubs = (task: Task, since: string | null): SubTask[] =>
  isClosed(task.status)
    ? []
    : (task.subtasks ?? []).filter(
        (sub) => !isClosed(sub.status) && planStateOf(sub, since) === 'submitted'
      )

export type PendingReview = { taskId: string; subId: string; at: string }

/** 全部待确认的，最早提交的在前。 */
export const pendingReviews = (tasks: readonly Task[], since: string | null): PendingReview[] =>
  tasks
    .flatMap((task) =>
      pendingSubs(task, since).map((sub) => ({
        taskId: task.id,
        subId: sub.id,
        at: reviewOf(sub)?.submitted.at ?? ''
      }))
    )
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

export const noticeStateOf = (notice: PlanNotice, now: number): PlanNotice['state'] =>
  notice.state === 'sending' && !(now - Date.parse(notice.at) < NOTICE_STALE_MS)
    ? 'unsure'
    : notice.state
