// 给面板的两个列表，以及本实例该不该对账。
import { realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { allSubtasks, type Pick } from '../domain/acceptance-sync'
import type { SubTask } from '../domain/task-model'
import type { SyncStatus } from '../protocol'
import { readSyncState, type SyncState } from '../storage/dispatch-accept-store'
import { DATA_DIR_ENV, resolveDataDir, type TaskFileStore } from '../storage/task-file-store'
import { mine } from './acceptance-sync-reconcile'
import { itemOf, type Snapshot, type SyncReader } from './acceptance-sync-reader'

export const FOREIGN_MESSAGE =
  '这个 Orca 用的不是默认数据目录（例如开发版），验收同步只在默认数据目录的 Orca 里进行'

/** 比较用的写法：取真实路径（取不到用原样），macOS / Windows 不分大小写。 */
async function samePathForm(path: string): Promise<string> {
  const full = resolve(path)
  const real = await realpath(full).catch(() => full)
  return process.platform === 'darwin' || process.platform === 'win32' ? real.toLowerCase() : real
}

/**
 * 本插件的数据目录固定在默认 Orca 下，另一个数据目录的 Orca（如开发版）看到同一批任务、
 * 却没有那些派发。用环境变量指定了数据目录（测试）时照常工作。
 */
export async function foreignOrca(
  env: Record<string, string | undefined> = process.env
): Promise<boolean> {
  const userData = env.ORCA_USER_DATA_PATH
  if (env[DATA_DIR_ENV] || !userData) {
    return false
  }
  const [used, own] = await Promise.all(
    [userData, dirname(resolveDataDir({ env }))].map(samePathForm)
  )
  return used !== own
}

export const autoDue = (pick: Pick, state: SyncState): boolean =>
  pick.basis.some(({ done }) => done.at >= Date.parse(state.enabledAt))

const isPending = (pick: Pick, state: SyncState): boolean => {
  const entry = state.entries[pick.relation.dispatchId]
  return (
    pick.closed &&
    pick.relation.acceptedBy === undefined &&
    entry?.state !== 'removed' &&
    (entry?.state === 'undone' || !autoDue(pick, state))
  )
}

export type Lists = {
  state: SyncState
  snap: Snapshot
  pending: Pick[]
  backfilled: string[]
}

/** 当前的待补记与已补记（只读）。query = 允许问 orca 命令，连标题一起取。 */
export async function readLists(
  reader: SyncReader,
  store: TaskFileStore,
  query: boolean
): Promise<Lists> {
  // 还没启用过：现在完成的都算启用前。
  const state = (await readSyncState(store.dataDir)) ?? {
    enabledAt: new Date().toISOString(),
    entries: {}
  }
  const recorded = Object.entries(state.entries)
    .filter(([, entry]) => entry.mode === 'backfill' && entry.state === 'recorded')
    .map(([id]) => id)
  const snap = await reader.snapshot(store, { extra: recorded, query })
  const pending = [...snap.picks.values()].filter((pick) => isPending(pick, state))
  const backfilled = recorded.filter((id) => mine(snap, id))
  if (query) {
    await reader.fillTitles(snap, [
      ...pending.map((pick) => pick.relation.dispatchId),
      ...backfilled
    ])
  }
  return { state, snap, pending, backfilled }
}

export function itemsOf({ state, snap, pending, backfilled }: Lists): {
  pending: SyncStatus['pending']
  backfilled: SyncStatus['backfilled']
} {
  const subs = allSubtasks(snap.tasks)
  return {
    pending: pending.map((pick) =>
      itemOf(
        snap,
        pick.relation.dispatchId,
        pick.basis.map(({ sub }) => sub),
        pick.endedAt
      )
    ),
    backfilled: backfilled.map((id) =>
      itemOf(
        snap,
        id,
        state.entries[id].subtasks
          .map((subId) => subs.get(subId))
          .filter((sub): sub is SubTask => sub !== undefined),
        snap.deliveries.get(id)?.endedAt ?? null
      )
    )
  }
}
