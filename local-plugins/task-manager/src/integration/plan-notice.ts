// 「方案已确认」通知：在后台发，结果记回发起它的那一次；停用时不留定时器。
import { chatRoute } from '../domain/chat-route'
import { reviewOf } from '../domain/plan-review'
import { buildApprovedMessage } from '../domain/plan-review-message'
import { findSubtask } from '../domain/subtask-rules'
import type { PlanNotice } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import { notFound, reason, type WorkerContext } from '../worker-shared'
import { installCli } from './cli-installer'
import { CLOSE_WAIT_MS, SEND_TIMEOUT_MS, unref } from './pass-notify'
import { reasonOf, sendNotice, type Delivery } from './pass-notify-send'
import { put, subOf, type Target } from './plan-review-sub'
import { readRouting } from './routing-reader'

export type PlanNotifier = {
  /** 后台发，请求不等它。 */
  start: (target: Target, attempt: PlanNotice) => void
  closed: () => boolean
  /** 停用：不再发，在发的最多再等一会儿。 */
  close: () => Promise<void>
}

export function createPlanNotifier(context: WorkerContext): PlanNotifier {
  const { orca } = context
  const running = new Set<Promise<void>>()
  let closed = false
  let giveUp = (): void => {}
  const abandoned = new Promise<'abandoned'>((resolve) => {
    giveUp = () => resolve('abandoned')
  })

  /** 只记到发起它的那一次通知上：重新通知过的，迟到的结果丢掉。 */
  const recordNotice = async (
    store: TaskFileStore,
    { taskId, subId }: Target,
    attempt: PlanNotice,
    outcome: Delivery
  ): Promise<void> => {
    const count = await store.transact((data) => {
      const task = data.tasks.find((t) => t.id === taskId)
      const sub = task && findSubtask(task, subId)
      const review = sub && reviewOf(sub)
      if (!task || !sub || !review?.approved || review.approved.notice.at !== attempt.at) {
        return { data: null, result: null }
      }
      const notice: PlanNotice = { ...attempt, ...outcome }
      const planReview = { ...review, approved: { ...review.approved, notice } }
      const next = put(task, { ...sub, planReview }, new Date().toISOString())
      return {
        data: { ...data, tasks: data.tasks.map((t) => (t.id === taskId ? next : t)) },
        result: data.tasks.length
      }
    })
    if (count !== null && !closed) {
      context.changed(count)
    }
  }

  const sendApproved = async (
    store: TaskFileStore,
    target: Target,
    attempt: PlanNotice,
    bot: string
  ): Promise<void> => {
    let expired = false
    let sending = false
    const compose = async (): Promise<Delivery> => {
      const { dataDir } = store
      const scriptPath = await installCli({ pluginDir: context.deps().pluginDir, dataDir }).catch(
        (error: unknown) => {
          throw new Error(`准备状态回写命令失败：${reason(error)}`)
        }
      )
      const task = (await store.read()).tasks.find((t) => t.id === target.taskId)
      if (!task) {
        throw notFound()
      }
      const sub = subOf(task, target.subId)
      const { subject, body } = buildApprovedMessage({ sub, bot, scriptPath })
      const route = chatRoute(task, sub, (await readRouting(dataDir)).routing)
      return sendNotice(
        { key: sub.key, message: { bot, route, title: subject, body } },
        {
          runOrca: (options) => context.deps(options).runOrca,
          log: (message) => orca.log(message),
          halted: () => expired || closed,
          onSend: () => {
            sending = true
          }
        }
      )
    }
    const answer = compose().catch((error: unknown): Delivery => ({
      state: 'failed',
      reason: reasonOf(error)
    }))
    let limit: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<'timeout'>((resolve) => {
      limit = setTimeout(() => resolve('timeout'), SEND_TIMEOUT_MS)
      unref(limit)
    })
    const first = await Promise.race([answer, timedOut, abandoned])
    clearTimeout(limit)
    // 停用时没等到：停在「正在通知」，过后按不确定显示。
    if (first === 'abandoned') {
      return
    }
    if (first !== 'timeout') {
      await recordNotice(store, target, attempt, first)
      return
    }
    expired = true
    await recordNotice(
      store,
      target,
      attempt,
      sending ? { state: 'unsure' } : { state: 'failed', reason: '查 Bot 超时' }
    )
    void answer.then(async (late) => {
      if (late.state === 'sent' && !closed) {
        await recordNotice(store, target, attempt, late)
      }
    })
  }

  const start = (target: Target, attempt: PlanNotice): void => {
    const { bot } = attempt
    if (!bot || closed) {
      return
    }
    const job: Promise<void> = sendApproved(context.store(), target, attempt, bot)
      .catch((error: unknown) => orca.log(`记录方案确认通知结果失败：${reason(error)}`))
      .finally(() => running.delete(job))
    running.add(job)
  }

  return {
    start,
    closed: () => closed,
    close: () => {
      closed = true
      const wait = setTimeout(giveUp, CLOSE_WAIT_MS)
      return Promise.allSettled(running).then(() => clearTimeout(wait))
    }
  }
}
