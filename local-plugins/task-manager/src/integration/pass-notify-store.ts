// 通知的数据读写：锁内占住一条、记下发送结果。这里不调用宿主。
import { chatRoute } from '../domain/chat-route'
import { dispatchIdsFor } from '../domain/dispatch-view'
import { buildPassMessage, nextNotice, setNotice, type NoticeSlot } from '../domain/pass-notice'
import type { PassNotice, SubTask, Task } from '../domain/task-model'
import type { TaskFileStore } from '../storage/task-file-store'
import type { readRouting } from './routing-reader'
import type { Delivery, NoticeMessage } from './pass-notify-send'

export type Claim = NoticeSlot & {
  taskId: string
  key: string
  notice: PassNotice
  message: NoticeMessage
}

type Routing = Awaited<ReturnType<typeof readRouting>>

function claimOn(
  task: Task,
  slot: NoticeSlot,
  at: string,
  { relations, routing }: Routing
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
      message: { bot, route: chatRoute(task, sub, routing), title: subject, body }
    }
  }
}

const replaceSub = (task: Task, next: SubTask): Task => ({
  ...task,
  subtasks: task.subtasks!.map((sub) => (sub.id === next.id ? next : sub))
})

/** 在锁内整理全部通知并占住一条；没什么可改时不写文件。 */
export function claimNext(store: TaskFileStore, stopped: () => boolean, relations: Routing) {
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

/** 记下结果；只改 notice。子任务已删除、或已记成发出则不记。 */
export function record(store: TaskFileStore, claim: Claim, outcome: Delivery): Promise<number> {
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
    const changed = replaceSub(task, setNotice(sub, claim.index, { ...claim.notice, ...outcome }))
    return {
      data: { ...data, tasks: data.tasks.map((item) => (item.id === task.id ? changed : item)) },
      result: data.tasks.length
    }
  })
}
