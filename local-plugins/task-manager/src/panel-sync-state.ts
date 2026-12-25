// 验收同步：两个列表的读取，以及补记 / 撤销。
import { atom, plugin, read, set, type PanelContext, type ReadonlyAtom } from 'orca'
import type { SyncItem, SyncStatus } from './protocol'
import { errorText } from './panel-state'

const STATUS_TIMEOUT_MS = 120_000
/** 逐条写入，超过默认的 30 秒；120 秒是宿主允许的上限。超时后台仍会写完。 */
const ACTION_TIMEOUT_MS = 120_000
const UNAVAILABLE = '暂时取不到验收同步信息'

export type SyncKind = 'backfill' | 'undo'
export type SyncBusy = { kind: SyncKind; all: boolean; ids: string[] }
export type SyncOutcome = {
  kind: SyncKind
  succeeded: number
  /** name 用于这一条已不在列表里时说明是哪条。 */
  failed: { dispatchId: string; name: string; reason: string }[]
  /** 整个请求没有返回结果：不知道成败，按 ids 是否还在列表里判断。 */
  error: string
  ids: string[]
}

/** null = 还没读到。刷新时保留上一次的内容。 */
export const syncAtom = atom<SyncStatus | null>('syncStatus', null)
export const syncBusyAtom = atom<SyncBusy | null>('syncBusy', null)
export const syncOutcomeAtom = atom<SyncOutcome | null>('syncOutcome', null)

let visibility: ReadonlyAtom<boolean> | null = null
let stale = false
let loading: { done: Promise<void>; again: boolean } | null = null

const hidden = (): boolean => visibility !== null && !read(visibility)

async function fetchStatus(): Promise<void> {
  let next: SyncStatus
  try {
    next = await plugin.request('sync.status', undefined, { timeoutMs: STATUS_TIMEOUT_MS })
  } catch {
    next = { state: 'ok', pending: [], backfilled: [], error: UNAVAILABLE }
  }
  const last = read(syncAtom)
  set(
    syncAtom,
    next.error && last ? { ...last, state: next.state, error: next.error } : { ...next }
  )
}

/** 不重叠读取；读取中又被要求时结束后补读一次，返回时读到的是调用之后的内容。 */
export function loadSync(): Promise<void> {
  if (hidden()) {
    stale = true
    return Promise.resolve()
  }
  if (loading) {
    loading.again = true
    return loading.done
  }
  const slot = { done: Promise.resolve(), again: false }
  loading = slot
  slot.done = (async () => {
    do {
      slot.again = false
      await fetchStatus()
    } while (slot.again && loading === slot)
    if (loading === slot) {
      loading = null
    }
  })()
  return slot.done
}

/** 隐藏期间错过的刷新，重新可见时补上。 */
export function resumeSync(): void {
  if (stale && !hidden()) {
    stale = false
    void loadSync()
  }
}

/** 打开验收设置页：上一次操作的结果不带过来。 */
export function showSync(): void {
  set(syncOutcomeAtom, null)
  void loadSync()
}

/** 每次面板运行一次：订阅推送并读取。进行中的操作保留，避免重复提交。 */
export function startSync(ctx: PanelContext): void {
  visibility = ctx.visible
  stale = false
  loading = null
  ctx.subscriptions.push(
    plugin.on('sync.changed', () => void loadSync()),
    plugin.on('tasks.changed', () => void loadSync())
  )
  showSync()
}

const nameOf = (item: SyncItem | undefined, id: string): string =>
  item?.subtasks.map((sub) => sub.key).join('、') || item?.title || id

async function act(kind: SyncKind, items: SyncItem[], all: boolean): Promise<void> {
  if (read(syncBusyAtom) || items.length === 0) {
    return
  }
  const ids = items.map((item) => item.dispatchId)
  set(syncBusyAtom, { kind, all, ids })
  set(syncOutcomeAtom, null)
  let outcome: SyncOutcome
  try {
    const result = await plugin.request(
      kind === 'backfill' ? 'sync.backfill' : 'sync.undo',
      { dispatchIds: ids },
      { timeoutMs: ACTION_TIMEOUT_MS }
    )
    outcome = {
      kind,
      succeeded: result.succeeded.length,
      failed: result.failed.map((failure) => ({
        ...failure,
        name: nameOf(
          items.find((item) => item.dispatchId === failure.dispatchId),
          failure.dispatchId
        )
      })),
      error: '',
      ids
    }
  } catch (error) {
    outcome = { kind, succeeded: 0, failed: [], error: errorText(error), ids }
  }
  // 列表读到最新之前按钮保持不可点。
  await loadSync()
  set(syncOutcomeAtom, outcome.failed.length > 0 || outcome.error ? outcome : null)
  set(syncBusyAtom, null)
}

export const backfill = (items: SyncItem[], all = false): Promise<void> =>
  act('backfill', items, all)
export const undo = (items: SyncItem[], all = false): Promise<void> => act('undo', items, all)
