// 打回方案：消息发出去才记录；已发出但没记成的，再点只补记录。
import { chatRoute } from '../domain/chat-route'
import { REJECT_REASON_MAX, reviewOf } from '../domain/plan-review'
import { buildRejectedMessage } from '../domain/plan-review-message'
import type { PlanRejected, PlanReview, PlanSubmitted, Task } from '../domain/task-model'
import { errorCode } from '../type-guards'
import { fail, findTask, mutateTask, reason, type WorkerContext } from '../worker-shared'
import { boundedOrca, lookupOrca } from './bounded-orca'
import { installCli } from './cli-installer'
import { deliver, locate, reasonOf, type Place } from './pass-notify-send'
import { hashPlan } from './plan-review-files'
import { awaiting, botOf, marked, put, stale, subOf, type Target } from './plan-review-sub'
import { readRouting } from './routing-reader'
import { DEADLINE_MS, SEND_MIN_MS } from './send-back'

export type PlanRejecter = {
  reject: (input: Target & { version: string; reason: string }) => Promise<Task>
  /** 这个子任务的打回消息还在发。 */
  busy: (subId: string) => boolean
}

/** 已经发出去的一次打回。 */
type Sent = { rejected: PlanRejected; submitted: PlanSubmitted }

const UNRECORDED = '已发给 Bot，但记录失败，再点一次只补记录、不重发'
const notSent = (why: string): Error => fail('not_sent', `没发出去：${why}`)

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

export function createPlanRejecter(context: WorkerContext, halted: () => boolean): PlanRejecter {
  const { orca } = context
  const rejecting = new Set<string>()
  /** 已发出但没记成的打回；只在内存里，插件重启后记不住。 */
  const unrecorded = new Map<string, Sent>()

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
      { halted: () => halted() || Date.now() >= deadline, onError: (e) => note('结果不确定', e) }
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

  const reject: PlanRejecter['reject'] = async (input) => {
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
  }

  return { reject, busy: (subId) => rejecting.has(slotOf(subId)) }
}
