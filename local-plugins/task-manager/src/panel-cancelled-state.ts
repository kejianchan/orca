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
/** 停完后仍在跑的保持打开子会话数；留到主人收起或重开面板。 */
export const keptOpenAtom = atom<Record<string, number>>('cancelledKeptOpen', {})

/** 同一取消项只有一轮在读；again = 读的途中又有变更，读完补一次。 */
const loading = new Map<string, { done: Promise<void>; again: boolean }>()

const without = <T>(map: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(map).filter(([name]) => name !== key))

export function unwatchCancelled(id: string): void {
  update(cancelWatchAtom, (map) => without(map, id))
  update(cancelledAtom, (map) => without(map, id))
}

export function dismissCancelled(id: string): void {
  update(keptOpenAtom, (map) => without(map, id))
  unwatchCancelled(id)
}

async function readOnce(id: string, stale: () => boolean): Promise<void> {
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
  let answer: CancelledSessions
  try {
    answer = await plugin.request('cancelled.sessions', watch, { timeoutMs: REQUEST_TIMEOUT_MS })
  } catch {
    // 下一轮再读。
    return
  }
  if (!read(cancelWatchAtom)[id] || answer.error) {
    return
  }
  if (answer.sessions.length === 0) {
    // 马上要补读时不据旧答复停止盯着。
    if (!stale()) {
      unwatchCancelled(id)
    }
    return
  }
  update(cancelledAtom, (map) => ({ ...map, [id]: { ...answer, at: Date.now() } }))
}

/** changed 为 false 是定时轮询：上一轮还没读完就跳过，不排补读。 */
export function reloadCancelled(id: string, changed = true): Promise<void> {
  const current = loading.get(id)
  if (current) {
    current.again ||= changed
    return current.done
  }
  const slot = { done: Promise.resolve(), again: false }
  loading.set(id, slot)
  slot.done = (async () => {
    do {
      slot.again = false
      await readOnce(id, () => slot.again)
    } while (slot.again)
    loading.delete(id)
  })()
  return slot.done
}

export function watchCancelled(taskId: string, subId: string | null): void {
  const id = subId ?? taskId
  update(cancelWatchAtom, (map) => ({ ...map, [id]: { taskId, subId } }))
  void reloadCancelled(id)
}

async function reloadAll(changed: boolean): Promise<void> {
  await Promise.all(Object.keys(read(cancelWatchAtom)).map((id) => reloadCancelled(id, changed)))
}

export async function confirmStop(id: string, dispatchId: string): Promise<void> {
  const watch = read(cancelWatchAtom)[id]
  if (!watch || read(stopArmAtom)?.busy) {
    return
  }
  set(stopArmAtom, { id, dispatchId, busy: true })
  let failure: string
  let kept = 0
  try {
    const answer = await plugin.request(
      'cancelled.stop',
      { ...watch, dispatchId },
      { timeoutMs: REQUEST_TIMEOUT_MS }
    )
    failure = answer.ok ? '' : answer.reason
    kept = answer.ok ? (answer.helpersKeptOpen ?? 0) : 0
  } catch (error) {
    failure = errorText(error)
  }
  update(stopErrorAtom, (map) => ({ ...map, [dispatchId]: failure }))
  if (kept > 0) {
    update(keptOpenAtom, (map) => ({ ...map, [id]: (map[id] ?? 0) + kept }))
  }
  await reloadCancelled(id)
  set(stopArmAtom, null)
}

/** 取消了的任务在默认筛选下看不到：还有会话在跑的要补进列表。 */
export function cancelledHolders(tasks: readonly Task[], visible: readonly Task[]): Task[] {
  const watch = read(cancelWatchAtom)
  const loaded = read(cancelledAtom)
  const kept = read(keptOpenAtom)
  const listed = (task: Task): boolean =>
    task.status === 'cancelled' &&
    watch[task.id] !== undefined &&
    (loaded[task.id]?.sessions.length ?? 0) > 0
  return tasks.filter((task) => (listed(task) || kept[task.id] > 0) && !visible.includes(task))
}

/** 每次面板运行一次。 */
export function startCancelled(ctx: PanelContext): void {
  loading.clear()
  const reload = (changed: boolean): void => {
    if (read(ctx.visible) && Object.keys(read(cancelWatchAtom)).length > 0) {
      void refresh().then(() => reloadAll(changed))
    }
  }
  const timer = setInterval(() => reload(false), POLL_MS)
  ctx.subscriptions.push(
    plugin.on('tasks.changed', () => reload(true)),
    { dispose: () => clearInterval(timer) }
  )
  reload(true)
}
