// 取消后还在跑的会话：盯着哪些任务 / 子任务、读列表、停止、收起。
import { atom, plugin, read, set, update, type PanelContext } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { Task } from './domain/task-model'
import type { CancelledSessions } from './protocol'
import { errorText, loadedAtom, refresh, tasksAtom } from './panel-state'

const POLL_MS = 10_000
const REQUEST_TIMEOUT_MS = 120_000

type Watch = { taskId: string; subId: string | null }

/** 键是任务或子任务 id。只记主人在面板里取消的；没收起、还有会话在跑就一直留着。 */
export const cancelWatchAtom = atom<Record<string, Watch>>('cancelWatch', {}, { persist: 'plugin' })
/** at 是读到的时间，「已运行多久」按它算。 */
export const cancelledAtom = atom<Record<string, CancelledSessions & { at: number }>>(
  'cancelled',
  {}
)
export const stopArmAtom = atom<{ id: string; dispatchId: string; busy: boolean } | null>(
  'cancelledStopArm',
  null
)
export const stopErrorAtom = atom<Record<string, string>>('cancelledStopError', {})

const latest = new Map<string, number>()

const without = <T>(map: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([name]) => name !== key))

export function unwatchCancelled(id: string): void {
  update(cancelWatchAtom, (map) => without(map, id))
  update(cancelledAtom, (map) => without(map, id))
}

export async function reloadCancelled(id: string): Promise<void> {
  const watch = read(cancelWatchAtom)[id]
  if (!watch || !read(loadedAtom)) {
    return
  }
  const task = read(tasksAtom).find((t) => t.id === watch.taskId)
  const item = task && watch.subId ? findSubtask(task, watch.subId) : task
  if (item?.status !== 'cancelled') {
    unwatchCancelled(id)
    return
  }
  const seq = (latest.get(id) ?? 0) + 1
  latest.set(id, seq)
  let answer: CancelledSessions
  try {
    answer = await plugin.request('cancelled.sessions', watch, { timeoutMs: REQUEST_TIMEOUT_MS })
  } catch {
    // 下一轮再读。
    return
  }
  if (latest.get(id) !== seq || !read(cancelWatchAtom)[id]) {
    return
  }
  if (answer.sessions.length === 0 && !answer.error) {
    unwatchCancelled(id)
    return
  }
  if (!answer.error) {
    update(cancelledAtom, (map) => ({ ...map, [id]: { ...answer, at: Date.now() } }))
  }
}

export function watchCancelled(taskId: string, subId: string | null): void {
  const id = subId ?? taskId
  update(cancelWatchAtom, (map) => ({ ...map, [id]: { taskId, subId } }))
  void reloadCancelled(id)
}

async function reloadAll(): Promise<void> {
  await Promise.all(Object.keys(read(cancelWatchAtom)).map(reloadCancelled))
}

export async function confirmStop(id: string, dispatchId: string): Promise<void> {
  const watch = read(cancelWatchAtom)[id]
  if (!watch || read(stopArmAtom)?.busy) {
    return
  }
  set(stopArmAtom, { id, dispatchId, busy: true })
  let failure: string
  try {
    const answer = await plugin.request(
      'cancelled.stop',
      { ...watch, dispatchId },
      { timeoutMs: REQUEST_TIMEOUT_MS }
    )
    failure = answer.ok ? '' : answer.reason
  } catch (error) {
    failure = errorText(error)
  }
  update(stopErrorAtom, (map) => ({ ...map, [dispatchId]: failure }))
  await reloadCancelled(id)
  set(stopArmAtom, null)
}

/** 取消了的任务在默认筛选下看不到：还有会话在跑的要补进列表。 */
export function cancelledHolders(tasks: readonly Task[], visible: readonly Task[]): Task[] {
  const watch = read(cancelWatchAtom)
  const loaded = read(cancelledAtom)
  return tasks.filter(
    (task) =>
      task.status === 'cancelled' &&
      watch[task.id] !== undefined &&
      (loaded[task.id]?.sessions.length ?? 0) > 0 &&
      !visible.includes(task)
  )
}

/** 每次面板运行一次。 */
export function startCancelled(ctx: PanelContext): void {
  latest.clear()
  const reload = (): void => {
    if (read(ctx.visible) && Object.keys(read(cancelWatchAtom)).length > 0) {
      void refresh().then(reloadAll)
    }
  }
  const timer = setInterval(reload, POLL_MS)
  ctx.subscriptions.push(plugin.on('tasks.changed', reload), {
    dispose: () => clearInterval(timer)
  })
  reload()
}
