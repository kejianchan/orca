// 发「验收通过」通知：锁内占住，锁外发送，再记结果。宿主调用从不在锁内。
import type { OrcaWorkerApi } from 'orca/worker'
import { dispatchIdsFor, type Relation } from '../domain/dispatch-view'
import {
  NOTICE_RETRY_MS,
  buildPassMessage,
  nextNotice,
  retryAt,
  setNotice,
  type NoticeSlot
} from '../domain/pass-notice'
import type { PassNotice, SubTask, Task } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import { foreignOrca } from './acceptance-sync-lists'
import { readRelations } from './dispatch-reader'
import { HandoffError, sendHandoff, type HandoffFailureCode } from './orca-host-handoff'

/** 确定没发出去的原因（记录页用）；send_failed 可能已经送达，不在此列。 */
const REASONS: Record<Exclude<HandoffFailureCode, 'send_failed'>, string> = {
  orca_outdated: '当前 Orca 版本不支持发消息，请更新 Orca',
  bot_not_found: '找不到这个 Bot',
  bot_paused: 'Bot 已暂停',
  bots_disabled: 'Bot 功能已关闭',
  capability_denied: '没有权限，请在 Orca 里给插件开启「给 Bot 发消息」'
}

type Claim = NoticeSlot & {
  taskId: string
  key: string
  notice: PassNotice
  message: { bot: string; title: string; body: string }
}

type Outcome =
  | { state: 'sent'; chatId: string }
  | { state: 'unsure' }
  | { state: 'failed'; reason: string }

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

function claimOn(
  task: Task,
  slot: NoticeSlot,
  at: string,
  relations: readonly Relation[]
): { task: Task; claim: Claim } {
  const sub = task.subtasks!.find((item) => item.id === slot.subId)!
  const { reason: _, ...previous } = sub.activity[slot.index].notice!
  const bot = (sub.assignee ?? task.assignee)!
  const notice: PassNotice = { ...previous, state: 'sending', bot, triedAt: at }
  const dispatches = dispatchIdsFor(task, sub.id, relations)
  const { subject, body } = buildPassMessage(task, sub, { cases: notice.cases, dispatches })
  return {
    task: replaceSub(task, setNotice(sub, slot.index, notice)),
    claim: {
      ...slot,
      taskId: task.id,
      key: sub.key,
      notice,
      message: { bot, title: subject, body }
    }
  }
}

const replaceSub = (task: Task, next: SubTask): Task => ({
  ...task,
  subtasks: task.subtasks!.map((sub) => (sub.id === next.id ? next : sub))
})

/** 在锁内整理全部通知并占住一条；没什么可改时不写文件。 */
function claimNext(store: TaskFileStore, stopped: () => boolean, relations: readonly Relation[]) {
  return store.transact((data) => {
    const now = Date.now()
    let claim: Claim | null = null
    let changed = false
    const tasks = stopped()
      ? data.tasks
      : data.tasks.map((task) => {
          const step = nextNotice(task, now)
          let next = step.task
          if (!claim && step.due) {
            const claimed = claimOn(next, step.due, new Date(now).toISOString(), relations)
            next = claimed.task
            claim = claimed.claim
          }
          changed ||= next !== task
          return next
        })
    return {
      data: changed ? { ...data, tasks } : null,
      result: { claim: claim as Claim | null, changed, count: tasks.length }
    }
  })
}

/** 记下结果；发出去的另记新会话。子任务已删除则不记。 */
function record(store: TaskFileStore, claim: Claim, outcome: Outcome): Promise<number> {
  return store.transact((data) => {
    const task = data.tasks.find((item) => item.id === claim.taskId)
    const sub = task?.subtasks?.find((item) => item.id === claim.subId)
    if (!task || !sub || sub.activity[claim.index]?.notice?.triedAt !== claim.notice.triedAt) {
      return { data: null, result: data.tasks.length }
    }
    const notice: PassNotice = {
      ...claim.notice,
      state: outcome.state,
      ...(outcome.state === 'failed' ? { reason: outcome.reason } : {})
    }
    const at = new Date().toISOString()
    let next = setNotice(sub, claim.index, notice)
    let changed = replaceSub(task, next)
    if (outcome.state === 'sent') {
      const { chatId } = outcome
      const history = [...next.assignHistory, { bot: claim.message.bot, at, chatId }]
      next = { ...next, assignHistory: history, updatedAt: at }
      changed = { ...replaceSub(task, next), updatedAt: at }
    }
    return {
      data: { ...data, tasks: data.tasks.map((item) => (item.id === task.id ? changed : item)) },
      result: data.tasks.length
    }
  })
}

export type PassNotifier = {
  use: (store: TaskFileStore) => void
  /** 后台发一轮；正在发时结束后补一次。 */
  request: () => void
  settled: () => Promise<void>
  /** 此后不再开始新的发送；正在发的那一条记完结果才算结束。 */
  close: () => Promise<void>
}

export function createPassNotifier(options: {
  orca: Pick<OrcaWorkerApi, 'host'>
  log: (message: string) => void
  onChanged: (count: number) => void
}): PassNotifier {
  const { orca, log, onChanged } = options
  let bound: TaskFileStore | null = null
  let running: Promise<void> | null = null
  let again = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const send = async ({ key, message }: Claim): Promise<Outcome> => {
    try {
      return { state: 'sent', ...(await sendHandoff(orca, message)) }
    } catch (error) {
      const code = error instanceof HandoffError ? error.code : 'send_failed'
      const detail = error instanceof HandoffError ? error.detail : reasonOf(error)
      log(`通知 ${key} 给 ${message.bot} 失败（${code}）：${detail}`)
      return code === 'send_failed'
        ? { state: 'unsure' }
        : { state: 'failed', reason: REASONS[code] }
    }
  }

  /** 不停在后台时也要到点重试，不只靠 5 分钟一次的定时联动。 */
  const schedule = (tasks: readonly Task[]): void => {
    clearTimeout(timer)
    const wait = Math.min(...tasks.map(retryAt)) - Date.now()
    if (!Number.isFinite(wait) || wait <= 0) {
      return
    }
    // 时钟被往回拨过时，最多也只等一个间隔。
    timer = setTimeout(request, Math.min(wait, NOTICE_RETRY_MS))
    // 插件类型把定时器当数字；Node 里是带 unref 的对象，没有就跳过。
    const handle: unknown = timer
    if (
      typeof handle === 'object' &&
      handle !== null &&
      'unref' in handle &&
      typeof handle.unref === 'function'
    ) {
      handle.unref()
    }
  }

  const deliver = async (store: TaskFileStore, stopped: () => boolean): Promise<void> => {
    // 开发版等另一个数据目录的 Orca 不发，留给默认的 Orca。
    if (stopped() || (await foreignOrca())) {
      return
    }
    while (!stopped()) {
      const { tasks } = await store.read()
      const now = Date.now()
      // 先不加锁试算：绝大多数时候什么都不用做。
      const steps = tasks.map((task) => ({ task, step: nextNotice(task, now) }))
      if (stopped() || steps.every(({ task, step }) => step.task === task && !step.due)) {
        if (!stopped()) {
          schedule(tasks)
        }
        return
      }
      const relations = await readRelations().catch(() => [])
      if (stopped()) {
        return
      }
      const { claim, changed, count } = await claimNext(store, stopped, relations)
      if (claim) {
        // 已经占住：即使这时停用，也发完并记下结果。
        const recorded = await record(store, claim, await send(claim))
        if (!stopped()) {
          onChanged(recorded)
        }
      } else if (changed) {
        if (!stopped()) {
          onChanged(count)
        }
      } else {
        return
      }
    }
  }

  const run = async (): Promise<void> => {
    // 让出一步：running 先赋值，下面才能在结束时清掉它。
    await Promise.resolve()
    while (again && !closed && bound) {
      again = false
      const store = bound
      try {
        await deliver(store, () => closed || bound !== store)
      } catch (error) {
        log(`验收通过通知失败：${reasonOf(error)}`)
      }
    }
    running = null
  }
  function request(): void {
    if (closed) {
      return
    }
    again = true
    running ??= run()
  }
  const settled = async (): Promise<void> => {
    await running
  }
  return {
    use: (store) => {
      bound = store
      again = false
      clearTimeout(timer)
    },
    request,
    settled,
    close: () => {
      closed = true
      clearTimeout(timer)
      return settled()
    }
  }
}
