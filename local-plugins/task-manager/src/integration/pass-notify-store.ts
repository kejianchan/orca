// 通知的数据读写：锁内占住一条、记下发送结果。这里不调用宿主。
import { dispatchIdsFor, type Relation } from '../domain/dispatch-view'
import { buildPassMessage, nextNotice, setNotice, type NoticeSlot } from '../domain/pass-notice'
import type { PassNotice, SubTask, Task } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'

export type Claim = NoticeSlot & {
  taskId: string
  key: string
  notice: PassNotice
  message: { bot: string; title: string; body: string }
}

export type Outcome =
  | { state: 'sent'; chatId: string }
  | { state: 'unsure' }
  | { state: 'failed'; reason: string }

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
export function claimNext(
  store: TaskFileStore,
  stopped: () => boolean,
  relations: readonly Relation[]
) {
  return store.transact((data) => {
    const now = Date.now()
    const claims: Claim[] = []
    let changed = false
    const tasks = stopped()
      ? data.tasks
      : data.tasks.map((task) => {
          const step = nextNotice(task, now)
          let next = step.task
          if (claims.length === 0 && step.due) {
            const claimed = claimOn(next, step.due, new Date(now).toISOString(), relations)
            next = claimed.task
            claims.push(claimed.claim)
          }
          changed ||= next !== task
          return next
        })
    return {
      data: changed ? { ...data, tasks } : null,
      result: { claim: claims.at(0), changed, tasks }
    }
  })
}

/** 记下结果；发出去的另记新会话。子任务已删除、或已记成发出则不记。 */
export function record(store: TaskFileStore, claim: Claim, outcome: Outcome): Promise<number> {
  return store.transact((data) => {
    const task = data.tasks.find((item) => item.id === claim.taskId)
    const sub = task?.subtasks?.find((item) => item.id === claim.subId)
    const current = sub?.activity[claim.index]?.notice
    if (
      !task ||
      !sub ||
      !current ||
      current.triedAt !== claim.notice.triedAt ||
      current.state === 'sent'
    ) {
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
