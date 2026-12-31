// 主人确认、打回方案。确认先记下再后台通知；打回发出去才记录。找会话和发送与打回修复共用。
import { noticeStateOf, reviewOf } from '../domain/plan-review'
import type { PlanNotice, PlanReview, Task } from '../domain/task-model'
import { fail, mutateTask, type WorkerContext } from '../worker-shared'
import { createPlanNotifier } from './plan-notice'
import { createPlanRejecter, type PlanRejecter } from './plan-reject'
import { awaiting, botOf, marked, openSub, put, type Target } from './plan-review-sub'

export type PlanReviewActions = {
  approve: (input: Target & { version: string }) => Promise<Task>
  reject: PlanRejecter['reject']
  notify: (input: Target) => Promise<Task>
  /** 停用：不再发，在发的最多再等一会儿。 */
  close: () => Promise<void>
}

const newNotice = (bot: string | null, at: string): PlanNotice =>
  bot ? { state: 'sending', at, bot } : { state: 'none', at }

export function createPlanReview(context: WorkerContext): PlanReviewActions {
  const notifier = createPlanNotifier(context)
  const rejecter = createPlanRejecter(context, notifier.closed)

  return {
    approve: async ({ taskId, subId, version }) => {
      let attempt: PlanNotice | undefined
      const task = await mutateTask(context, taskId, (current) => {
        if (rejecter.busy(subId)) {
          throw fail('busy', '打回消息正在发送，请稍候')
        }
        const [sub, review] = awaiting(current, subId, version)
        const at = new Date().toISOString()
        attempt = newNotice(botOf(current, sub), at)
        const planReview: PlanReview = {
          ...review,
          state: 'approved',
          approved: { at, notice: attempt }
        }
        return put(
          current,
          { ...sub, planReview, activity: marked(sub, at, { kind: 'approve' }) },
          at
        )
      })
      if (attempt) {
        notifier.start({ taskId, subId }, attempt)
      }
      return task
    },

    reject: rejecter.reject,

    notify: async ({ taskId, subId }) => {
      let attempt: PlanNotice | undefined
      const task = await mutateTask(context, taskId, (current) => {
        const sub = openSub(current, subId)
        const review = reviewOf(sub)
        if (review?.state !== 'approved' || !review.approved) {
          throw fail('not_submitted', '方案还没有确认')
        }
        const now = Date.now()
        if (noticeStateOf(review.approved.notice, now) === 'sending') {
          throw fail('busy', '正在通知，请稍候')
        }
        const at = new Date(now).toISOString()
        attempt = newNotice(botOf(current, sub), at)
        const planReview = { ...review, approved: { ...review.approved, notice: attempt } }
        return put(current, { ...sub, planReview }, at)
      })
      if (attempt) {
        notifier.start({ taskId, subId }, attempt)
      }
      return task
    },

    close: notifier.close
  }
}
