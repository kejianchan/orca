// 主人确认、打回方案。确认先记下再后台通知；打回发出去才记录。找会话和发送与打回修复共用。
import { chatRoute } from '../domain/chat-route'
import { REJECT_REASON_MAX, noticeStateOf, reviewOf } from '../domain/plan-review'
import { buildApprovedMessage, buildRejectedMessage } from '../domain/plan-review-message'
import { findSubtask } from '../domain/subtask-rules'
import {
  OWNER_NAME,
  isClosed,
  type PlanNotice,
  type PlanRejected,
  type PlanReview,
  type PlanSubmitted,
  type ReviewMark,
  type SubTask,
  type Task
} from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import { errorCode } from '../type-guards'
import { fail, findTask, mutateTask, notFound, reason, type WorkerContext } from '../worker-shared'
import { boundedOrca, lookupOrca } from './bounded-orca'
import { installCli } from './cli-installer'
import { CLOSE_WAIT_MS, SEND_TIMEOUT_MS, unref } from './pass-notify'
import {
  deliver,
  locate,
  reasonOf,
  sendNotice,
  type Delivery,
  type Place
} from './pass-notify-send'
import { hashPlan, planVersion } from './plan-review-files'
import { readRouting } from './routing-reader'
import { DEADLINE_MS, SEND_MIN_MS } from './send-back'

type Target = { taskId: string; subId: string }

export type PlanReviewActions = {
  approve: (input: Target & { version: string }) => Promise<Task>
  reject: (input: Target & { version: string; reason: string }) => Promise<Task>
  notify: (input: Target) => Promise<Task>
  /** 停用：不再发，在发的最多再等一会儿。 */
  close: () => Promise<void>
}

/** 已经发出去的一次打回。 */
type Sent = { rejected: PlanRejected; submitted: PlanSubmitted }

const UNRECORDED = '已发给 Bot，但记录失败，再点一次只补记录、不重发'
const stale = (): Error => fail('stale', '方案刚有改动，请刷新后再看')
const notSent = (why: string): Error => fail('not_sent', `没发出去：${why}`)

function subOf(task: Task, subId: string): SubTask {
  const sub = findSubtask(task, subId)
  if (!sub) {
    throw fail('not_found', '找不到这条子任务，可能已被删除')
  }
  return sub
}

function openSub(task: Task, subId: string): SubTask {
  const sub = subOf(task, subId)
  if (isClosed(sub.status)) {
    throw fail('closed', '子任务已完成或已取消')
  }
  return sub
}

/** 主人看到的那份还在、且在等确认。 */
function awaiting(task: Task, subId: string, version: string): [SubTask, PlanReview] {
  const sub = openSub(task, subId)
  if (planVersion(sub) !== version) {
    throw stale()
  }
  const review = reviewOf(sub)
  if (review?.state !== 'submitted') {
    throw fail('not_submitted', '方案不在待确认状态')
  }
  return [sub, review]
}

const botOf = (task: Task, sub: SubTask): string | null => sub.assignee ?? task.assignee

const put = (task: Task, sub: SubTask, at: string): Task => ({
  ...task,
  subtasks: task.subtasks?.map((item) => (item.id === sub.id ? { ...sub, updatedAt: at } : item)),
  updatedAt: at
})

/** 记一条操作记录；不改阶段，to 不能为 null（旧版会把数据判为损坏）。 */
const marked = (sub: SubTask, at: string, review: ReviewMark): SubTask['activity'] => [
  ...sub.activity,
  {
    at,
    by: OWNER_NAME,
    action: 'progress',
    from: sub.stage,
    to: sub.stage ?? 'plan',
    note: '',
    review
  }
]

const newNotice = (bot: string | null, at: string): PlanNotice =>
  bot ? { state: 'sending', at, bot } : { state: 'none', at }

/** 打回已发出：当时那次提交还在等的才改成已打回；之后又提交过的只留下这次打回。 */
function recordRejection(task: Task, subId: string, { rejected, submitted }: Sent): Task {
  const sub = subOf(task, subId)
  const review = reviewOf(sub)
  const same = review?.state === 'submitted' && review.submitted.at === submitted.at
  const planReview: PlanReview = review
    ? { ...review, state: same ? 'rejected' : review.state, rejected }
    : { state: 'withdrawn', submitted, rejected }
  const { at, bot, reason: why } = rejected
  const activity = marked(sub, at, { kind: 'reject', reason: why, bot })
  return put(task, { ...sub, planReview, activity }, at)
}

export function createPlanReview(context: WorkerContext): PlanReviewActions {
  const { orca } = context
  const rejecting = new Set<string>()
  /** 已发出但没记成的打回；只在内存里，插件重启后记不住。 */
  const unrecorded = new Map<string, Sent>()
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

  /** 后台发，请求不等它。 */
  const startNotice = (target: Target, attempt: PlanNotice): void => {
    const { bot } = attempt
    if (!bot || closed) {
      return
    }
    const job: Promise<void> = sendApproved(context.store(), target, attempt, bot)
      .catch((error: unknown) => orca.log(`记录方案确认通知结果失败：${reason(error)}`))
      .finally(() => running.delete(job))
    running.add(job)
  }

  const slotOf = (subId: string): string => `${context.store().dataDir}\n${subId}`

  const save = async (taskId: string, subId: string, sent: Sent): Promise<Task> => {
    const slot = slotOf(subId)
    try {
      const task = await mutateTask(context, taskId, (current) =>
        recordRejection(current, subId, sent)
      )
      unrecorded.delete(slot)
      return task
    } catch (error) {
      unrecorded.set(slot, sent)
      orca.log(`记录打回方案失败：${reason(error)}`)
      throw fail(errorCode(error) ?? 'io', UNRECORDED)
    }
  }

  /** 查会话、核对、发送；返回发出去的内容。 */
  const sendRejected = async (
    { taskId, subId, version }: Target & { version: string },
    why: string,
    deadline: number
  ): Promise<Sent> => {
    const { dataDir } = context.store()
    const check = async () => {
      const task = await findTask(context, taskId)
      const [sub, review] = awaiting(task, subId, version)
      const bot = botOf(task, sub)
      if (!bot) {
        throw fail('no_assignee', '还没有负责人，请先指派')
      }
      return { task, sub, review, bot }
    }
    const first = await check()
    const { bot } = first
    let scriptPath: string
    try {
      scriptPath = await installCli({ pluginDir: context.deps().pluginDir, dataDir })
    } catch (error) {
      throw fail('cli_install_failed', `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`)
    }
    const files = await hashPlan(dataDir, first.sub)
    const route = chatRoute(first.task, first.sub, (await readRouting(dataDir)).routing)
    const note = (what: string, error: unknown): void =>
      orca.log(`打回方案 ${first.sub.key} 给 ${bot} ${what}：${reasonOf(error)}`)
    let place: Place
    try {
      place = await locate(lookupOrca(context, deadline), { bot, route })
    } catch (error) {
      note('没发出去', error)
      throw notSent(reasonOf(error))
    }
    // 查会话期间方案或负责人可能变了。
    const latest = await check()
    if (latest.bot !== bot) {
      throw stale()
    }
    if (deadline - Date.now() < SEND_MIN_MS) {
      throw notSent('准备时间过长，请再点一次')
    }
    const message = buildRejectedMessage({ sub: latest.sub, bot, scriptPath, reason: why })
    const delivery = await deliver(
      boundedOrca(context, deadline),
      { bot, route, title: message.subject, body: message.body },
      place,
      { halted: () => closed || Date.now() >= deadline, onError: (e) => note('结果不确定', e) }
    )
    if (delivery.state === 'failed') {
      throw notSent(delivery.reason)
    }
    if (delivery.state === 'unsure') {
      throw fail('unsure', '不确定有没有发出去，请先到 Bot 的会话里看，没收到再点')
    }
    const detour = delivery.detour ? { detour: delivery.detour } : {}
    return {
      rejected: { at: new Date().toISOString(), bot, reason: why, ...detour, files },
      submitted: latest.review.submitted
    }
  }

  return {
    approve: async ({ taskId, subId, version }) => {
      let attempt: PlanNotice | undefined
      const task = await mutateTask(context, taskId, (current) => {
        if (rejecting.has(slotOf(subId))) {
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
        startNotice({ taskId, subId }, attempt)
      }
      return task
    },

    reject: async (input) => {
      const deadline = Date.now() + DEADLINE_MS
      const { taskId, subId, reason: why } = input
      if (typeof why !== 'string' || why.trim() === '' || why.length > REJECT_REASON_MAX) {
        throw fail('invalid', `请写打回意见，最多 ${REJECT_REASON_MAX} 字`)
      }
      const slot = slotOf(subId)
      if (rejecting.has(slot)) {
        throw fail('busy', '正在发送打回消息，请稍候')
      }
      rejecting.add(slot)
      try {
        const missed = unrecorded.get(slot)
        if (missed) {
          // 只补记录，用当时发出的意见；之后又提交过的，这次的意见接着发。
          const saved = await save(taskId, subId, missed)
          if (reviewOf(subOf(saved, subId))?.submitted.at === missed.submitted.at) {
            return saved
          }
        }
        return await save(taskId, subId, await sendRejected(input, why, deadline))
      } finally {
        rejecting.delete(slot)
      }
    },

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
        startNotice({ taskId, subId }, attempt)
      }
      return task
    },

    close: () => {
      closed = true
      const wait = setTimeout(giveUp, CLOSE_WAIT_MS)
      return Promise.allSettled(running).then(() => clearTimeout(wait))
    }
  }
}
