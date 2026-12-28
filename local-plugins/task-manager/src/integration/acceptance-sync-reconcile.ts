// 对账前半段：找回记录文件里丢了的条目，核对记过的。
import { allSubtasks, lastDone, type Pick } from '../domain/acceptance-sync'
import type { SubTask } from '../domain/task-model'
import { putSyncEntry, type SyncEntry, type SyncState } from '../storage/dispatch-accept-store'
import type { Snapshot } from './acceptance-sync-reader'
import type { SyncWriter } from './acceptance-sync-writer'

export const PLUGIN_ACTOR = 'plugin:local.task-manager'

export const mine = (snap: Snapshot, id: string): boolean =>
  snap.relations.get(id)?.acceptedBy === PLUGIN_ACTOR

/**
 * 条目里依据的完成时间换成现在的：之后时间再变，才算离开过已完成又重新完成。
 * 现在不是已完成的保留原值。返回是否改了。
 */
export function rebase(entry: SyncEntry, done: readonly SubTask[]): boolean {
  let changed = false
  for (const sub of done) {
    const at = lastDone(sub)?.at
    if (at !== undefined && entry.doneAt[sub.id] !== at) {
      entry.doneAt[sub.id] = at
      changed = true
    }
  }
  return changed
}

export const doneOf = (entry: SyncEntry, subs: ReadonlyMap<string, SubTask>): SubTask[] =>
  entry.subtasks.map((id) => subs.get(id)).filter((sub): sub is SubTask => sub?.status === 'done')

/**
 * 还找得到的依据里没有一个是已完成（删掉的依据不算数）。一个都找不到（数据文件缺失等）不算。
 */
const reopened = (entry: SyncEntry, subs: ReadonlyMap<string, SubTask>): boolean => {
  const found = entry.subtasks.map((id) => subs.get(id)).filter((sub) => sub !== undefined)
  return found.length > 0 && found.every((sub) => sub.status !== 'done')
}

/** 派发记录里是插件记的、记录文件里却没有（丢失、损坏）：分不清自动还是补记，按补记找回。 */
async function adopt(
  dataDir: string,
  state: SyncState,
  snap: Snapshot,
  stopped: () => boolean
): Promise<boolean> {
  const subs = [...allSubtasks(snap.tasks).values()]
  let found = false
  for (const id of snap.relations.keys()) {
    if (stopped()) {
      break
    }
    // 能按补记规则认出依据的只用依据；认不出（都已改回等）才算上全部直接关联的。
    const linked =
      snap.picks.get(id)?.basis.map(({ sub }) => sub) ??
      subs.filter((sub) => sub.dispatches.includes(id))
    if (!mine(snap, id) || state.entries[id] || linked.length === 0) {
      continue
    }
    const entry: SyncEntry = {
      subtasks: linked.map((sub) => sub.id),
      doneAt: {},
      at: new Date().toISOString(),
      mode: 'backfill',
      state: 'recorded'
    }
    rebase(entry, linked)
    await putSyncEntry(dataDir, state, id, entry)
    found = true
  }
  return found
}

/** 一条记过的派发现在该改成什么：null 删除，undefined 不动。 */
function settle(
  entry: SyncEntry,
  snap: Snapshot,
  id: string,
  done: SubTask[],
  basis: Pick['basis']
): SyncEntry | null | undefined {
  const next: SyncEntry = {
    ...entry,
    subtasks: [...entry.subtasks],
    doneAt: { ...entry.doneAt }
  }
  // 记着「被拒」而派发记录里其实是插件记的（别的实例写的条目）：按记上了处理。
  const waiting =
    entry.state === 'removed' ||
    entry.state === 'undone' ||
    (entry.state === 'refused' && !mine(snap, id))
  if (waiting) {
    const redone = done.some((sub) => {
      const at = lastDone(sub)?.at
      return entry.doneAt[sub.id] !== undefined && at !== entry.doneAt[sub.id]
    })
    return redone ? null : undefined
  }
  if (!snap.relations.has(id)) {
    return undefined
  }
  if (!mine(snap, id)) {
    if (entry.state !== 'recorded') {
      return undefined
    }
    // 别处撤掉了：以此刻的完成时间为基准，之前的重新完成不算。
    rebase(next, done)
    next.state = entry.mode === 'auto' ? 'removed' : 'undone'
    return next
  }
  // 后来又有依据完成的一并记下。
  let changed = entry.state !== 'recorded'
  next.state = 'recorded'
  for (const { sub } of basis) {
    if (!next.subtasks.includes(sub.id)) {
      next.subtasks.push(sub.id)
      changed = true
    }
  }
  changed = rebase(next, [...done, ...basis.map(({ sub }) => sub)]) || changed
  return changed ? next : undefined
}

/**
 * 依据离开已完成就撤销，被别处撤掉的不再补。written = 改了编排，dirty = 只改了记录文件。
 */
export async function reconcile(
  dataDir: string,
  state: SyncState,
  snap: Snapshot,
  writer: SyncWriter,
  stopped: () => boolean
): Promise<{ written: boolean; dirty: boolean }> {
  const subs = allSubtasks(snap.tasks)
  let written = false
  let dirty = await adopt(dataDir, state, snap, stopped)
  for (const [id, entry] of Object.entries(state.entries)) {
    if (stopped()) {
      break
    }
    const done = doneOf(entry, subs)
    let next: SyncEntry | null | undefined
    if (done.length > 0) {
      next = settle(entry, snap, id, done, snap.picks.get(id)?.basis ?? [])
    } else if (reopened(entry, subs) && snap.relations.has(id)) {
      if (mine(snap, id)) {
        const { keep } = await writer.revoke(id)
        if (stopped()) {
          break
        }
        if (keep) {
          continue
        }
        written = true
      }
      next = null
    }
    if (next !== undefined) {
      await putSyncEntry(dataDir, state, id, next)
      dirty = true
    }
  }
  return { written, dirty }
}
