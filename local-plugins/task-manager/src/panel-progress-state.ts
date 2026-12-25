// 派发进度与验收：状态、动作，以及面板可见时的定时刷新。
import { atom, plugin, read, update, type PanelContext, type ReadonlyAtom } from 'orca'
import { openSessionNotice } from './domain/open-session-messages'
import type { AcceptanceRef, TaskProgress } from './protocol'
import {
  detailAtom,
  draftAtom,
  errorText,
  expandedAtom,
  refresh,
  toggleExpanded,
  visibleTasks
} from './panel-state'

export const POLL_MS = 15_000
/** 只读可见性与时间的轻量节拍；重新可见后最多晚这么久恢复。 */
const TICK_MS = 1000
/** 一次进度读取要串多条 orca 命令，默认 30 秒不够。 */
const PROGRESS_TIMEOUT_MS = 120_000
const OPEN_TIMEOUT_MS = 120_000

/** data 是最近一次读到的结果；failed 表示最近一次读取没成功。 */
export type ProgressEntry = { data: TaskProgress | null; failed: boolean }
export const progressAtom = atom<Record<string, ProgressEntry>>('progress', {})

export const linkErrorAtom = atom<Record<string, string>>('linkError', {})
export const openErrorAtom = atom<Record<string, string>>('openDispatchError', {})
/** 正在打开的派发：回来之前再点不重复。 */
const opening = new Set<string>()

let visibility: ReadonlyAtom<boolean> | null = null
let lastPoll = 0
/** 隐藏期间错过过刷新：重新可见时立即补。 */
let stale = false
let listing = false
const loading = new Map<string, { done: Promise<void>; again: boolean }>()

const hidden = (): boolean => visibility !== null && !read(visibility)

async function fetchProgress(taskId: string): Promise<void> {
  try {
    const data = await plugin.request(
      'tasks.progress',
      { taskId },
      { timeoutMs: PROGRESS_TIMEOUT_MS }
    )
    update(progressAtom, (map) => ({ ...map, [taskId]: { data, failed: false } }))
  } catch {
    update(progressAtom, (map) => ({
      ...map,
      [taskId]: { data: map[taskId]?.data ?? null, failed: true }
    }))
  }
}

/** 同一任务不重叠读取；读取中又被要求时结束后补一次。 */
export function loadProgress(taskId: string): Promise<void> {
  if (hidden()) {
    stale = true
    return Promise.resolve()
  }
  const current = loading.get(taskId)
  if (current) {
    current.again = true
    return current.done
  }
  const slot = { done: Promise.resolve(), again: false }
  loading.set(taskId, slot)
  slot.done = (async () => {
    do {
      slot.again = false
      await fetchProgress(taskId)
    } while (slot.again && !hidden())
    loading.delete(taskId)
  })()
  return slot.done
}

/** 需要进度的任务：打开的详情，否则列表里展开着的卡片。 */
function wantedTasks(): string[] {
  if (read(draftAtom)) {
    return []
  }
  const detail = read(detailAtom)
  if (detail) {
    return [detail.taskId]
  }
  const expanded = read(expandedAtom)
  return visibleTasks()
    .filter((task) => expanded[task.id] === true)
    .map((task) => task.id)
}

/** 刷新任务列表和需要的进度；上一次还没回来的跳过。 */
async function refreshAll(): Promise<void> {
  if (!listing) {
    listing = true
    await refresh()
    listing = false
  }
  await Promise.all(
    wantedTasks()
      .filter((id) => !loading.has(id))
      .map(loadProgress)
  )
}

export async function pollTick(now = Date.now()): Promise<void> {
  if (hidden()) {
    stale = true
    return
  }
  if (!stale && now - lastPoll < POLL_MS) {
    return
  }
  stale = false
  lastPoll = now
  await refreshAll()
}

/** 每次面板运行一次：首次拉取、订阅推送、启动定时刷新。 */
export function startPolling(ctx: PanelContext): void {
  visibility = ctx.visible
  lastPoll = Date.now()
  stale = false
  listing = false
  loading.clear()
  opening.clear()
  const changed = async (): Promise<void> => {
    if (hidden()) {
      stale = true
      return
    }
    await refresh()
    await Promise.all(wantedTasks().map(loadProgress))
  }
  const timer = setInterval(() => void pollTick(), TICK_MS)
  ctx.subscriptions.push(
    plugin.on('tasks.changed', () => void changed()),
    { dispose: () => clearInterval(timer) }
  )
  void changed()
}

export function toggleCard(taskId: string): void {
  toggleExpanded(taskId)
  if (read(expandedAtom)[taskId]) {
    void loadProgress(taskId)
  }
}

export async function linkDispatch(
  taskId: string,
  dispatchId: string,
  subId: string
): Promise<void> {
  update(linkErrorAtom, (map) => ({ ...map, [dispatchId]: '' }))
  try {
    await plugin.request('subtasks.link', { taskId, dispatchId, subId })
  } catch (error) {
    update(linkErrorAtom, (map) => ({ ...map, [dispatchId]: errorText(error) }))
    return
  }
  await refresh()
  await loadProgress(taskId)
}

export async function openDispatch(dispatchId: string, title: string): Promise<void> {
  if (opening.has(dispatchId)) {
    return
  }
  opening.add(dispatchId)
  update(openErrorAtom, (map) => ({ ...map, [dispatchId]: '' }))
  try {
    // 恢复已关闭的会话可能超过默认的 30 秒。
    await plugin.request('dispatches.open', { dispatchId, title }, { timeoutMs: OPEN_TIMEOUT_MS })
  } catch (error) {
    update(openErrorAtom, (map) => ({ ...map, [dispatchId]: openSessionNotice(errorText(error)) }))
  } finally {
    opening.delete(dispatchId)
  }
}

/** 登记内容的指纹（产品顺序无关）：引用或任一产品提交变了，旧的结果和执行状态都作废。 */
export const registrationKey = (item: Pick<AcceptanceRef, 'ref' | 'products'>): string =>
  JSON.stringify([item.ref, [...item.products].sort()])
