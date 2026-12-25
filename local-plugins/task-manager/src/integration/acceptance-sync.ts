// 验收同步的执行：对账一轮、手动补记与撤销、给面板的列表。写操作排队执行，同一时间只有一个。
import type { OrcaWorkerApi } from 'orca/worker'
import { allSubtasks, lastDone, type Pick } from '../domain/acceptance-sync'
import type { SubTask } from '../domain/task-model'
import type { SyncActionResult, SyncStatus } from '../protocol'
import { readSyncState, writeSyncState, type SyncState } from '../storage/dispatch-accept-store'
import type { TaskFileStore } from '../storage/task-file-store'
import { createSyncReader, itemOf, type Snapshot } from './acceptance-sync-reader'
import { createSyncStateLoader } from './acceptance-sync-state'
import { createSyncWriter } from './acceptance-sync-writer'
import { OUTDATED_MESSAGE, hostCanAccept } from './orca-host-accept'
import type { RunOrca } from './orca-cli'

export const PLUGIN_ACTOR = 'plugin:local.task-manager'

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

type Options = {
  orca: OrcaWorkerApi
  runOrca: () => RunOrca
  /** 对账写了数据后通知面板。 */
  onChanged: () => void
}

export type AcceptanceSync = {
  /** 换数据目录：旧目录在跑的那轮就此停下。 */
  use: (store: TaskFileStore) => void
  /** 启用时间在第一次读列表时记下。 */
  ensureEnabled: (dataDir: string) => Promise<void>
  /** 后台对账一轮；正在跑时结束后补一次。 */
  request: () => void
  status: () => Promise<SyncStatus>
  backfill: (dispatchIds: string[]) => Promise<SyncActionResult>
  undo: (dispatchIds: string[]) => Promise<SyncActionResult>
  /** 此后不再开始任何读写。不等在途请求：它回来后什么也不写。 */
  close: () => void
}

export function createAcceptanceSync({ orca, runOrca, onChanged }: Options): AcceptanceSync {
  let bound: TaskFileStore | null = null
  let closed = false
  let queued = false
  let tail: Promise<unknown> = Promise.resolve()
  const reader = createSyncReader(runOrca, (message) => orca.log(message))
  const writer = createSyncWriter(orca)
  const loadState = createSyncStateLoader()

  const exclusive = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run)
    tail = next.catch(() => undefined)
    return next
  }

  const mine = (snap: Snapshot, id: string): boolean =>
    snap.relations.get(id)?.acceptedBy === PLUGIN_ACTOR

  const autoDue = (pick: Pick, state: SyncState): boolean =>
    pick.basis.some(({ done }) => done.at >= Date.parse(state.enabledAt))

  const isPending = (pick: Pick, state: SyncState): boolean => {
    const id = pick.relation.dispatchId
    const entry = state.entries[id]
    return (
      pick.closed &&
      pick.relation.acceptedBy === undefined &&
      entry?.state !== 'removed' &&
      (entry?.state === 'undone' || !autoDue(pick, state))
    )
  }

  async function round(store: TaskFileStore): Promise<void> {
    const stopped = (): boolean => closed || bound !== store
    if (stopped()) {
      return
    }
    const { dataDir } = store
    const state = await loadState(dataDir)
    if (!hostCanAccept(orca) || stopped()) {
      return
    }
    const snap = await reader.snapshot(store)
    const subs = allSubtasks(snap.tasks)
    let written = false
    let dirty = false

    // 先核对记过的：依据离开已完成就撤销，被别处撤掉的不再补。
    for (const [id, entry] of Object.entries(state.entries)) {
      if (stopped()) {
        return
      }
      const relation = snap.relations.get(id)
      const done = entry.subtasks
        .map((subId) => subs.get(subId))
        .filter((sub): sub is SubTask => sub?.status === 'done')
      if (done.length === 0) {
        if (!relation) {
          continue
        }
        if (mine(snap, id)) {
          const { keep } = await writer.revoke(id)
          if (stopped()) {
            return
          }
          if (keep) {
            continue
          }
          written = true
        }
        delete state.entries[id]
        dirty = true
        continue
      }
      const redone = done.some((sub) => {
        const at = lastDone(sub)?.at
        return entry.doneAt[sub.id] !== undefined && at !== entry.doneAt[sub.id]
      })
      if ((entry.state === 'removed' || entry.state === 'undone') && redone) {
        delete state.entries[id]
        dirty = true
      } else if (entry.state === 'writing' && mine(snap, id)) {
        entry.state = 'recorded'
        dirty = true
      } else if (entry.state === 'recorded' && relation && !mine(snap, id)) {
        entry.state = entry.mode === 'auto' ? 'removed' : 'undone'
        dirty = true
      } else if (entry.state === 'recorded') {
        // 后来又有依据完成的一并记下。
        for (const { sub, done: at } of snap.picks.get(id)?.basis ?? []) {
          if (!entry.subtasks.includes(sub.id)) {
            entry.subtasks.push(sub.id)
            entry.doneAt[sub.id] = at.at
            dirty = true
          }
        }
      }
    }
    if (dirty) {
      await writeSyncState(dataDir, state)
    }

    for (const pick of snap.picks.values()) {
      if (stopped()) {
        return
      }
      const entry = state.entries[pick.relation.dispatchId]
      if (
        !pick.closed ||
        pick.relation.acceptedBy !== undefined ||
        (entry && entry.state !== 'writing') ||
        !autoDue(pick, state)
      ) {
        continue
      }
      const failure = await writer.record(dataDir, state, pick, 'auto', stopped)
      written ||= failure === null
      // 没权限时其余的也一样，下一轮再试。
      if (writer.denied()) {
        break
      }
    }
    if ((written || dirty) && !stopped()) {
      onChanged()
    }
  }

  function request(): void {
    if (closed || !bound) {
      return
    }
    if (queued) {
      return
    }
    queued = true
    void exclusive(async () => {
      queued = false
      if (bound) {
        await round(bound)
      }
    }).catch((error: unknown) => orca.log(`验收同步失败：${reasonOf(error)}`))
  }

  /** 当前的待补记与已补记（只读）。 */
  async function lists(
    store: TaskFileStore
  ): Promise<{ state: SyncState; snap: Snapshot; pending: Pick[]; backfilled: string[] }> {
    // 还没启用过：现在完成的都算启用前。
    const state = (await readSyncState(store.dataDir)) ?? {
      enabledAt: new Date().toISOString(),
      entries: {}
    }
    const recorded = Object.entries(state.entries)
      .filter(([, entry]) => entry.mode === 'backfill' && entry.state === 'recorded')
      .map(([id]) => id)
    const snap = await reader.snapshot(store, recorded)
    // 标题只在结束记录里没有，列出来的那些才去问。
    const pending = [...snap.picks.values()].filter((pick) => isPending(pick, state))
    const backfilled = recorded.filter((id) => mine(snap, id))
    await reader.fillTitles(snap, [
      ...pending.map((pick) => pick.relation.dispatchId),
      ...backfilled
    ])
    return { state, snap, pending, backfilled }
  }

  async function status(): Promise<SyncStatus> {
    const empty = { pending: [], backfilled: [] }
    if (!hostCanAccept(orca)) {
      return { state: 'outdated', ...empty }
    }
    const state = writer.denied() ? 'denied' : 'ok'
    if (!bound || closed) {
      return { state, ...empty }
    }
    try {
      const { state: saved, snap, pending, backfilled } = await lists(bound)
      const subs = allSubtasks(snap.tasks)
      return {
        state,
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
            saved.entries[id].subtasks
              .map((subId) => subs.get(subId))
              .filter((sub): sub is SubTask => sub !== undefined),
            snap.deliveries.get(id)?.endedAt ?? null
          )
        )
      }
    } catch (error) {
      orca.log(`验收同步读取失败：${reasonOf(error)}`)
      return { state, ...empty, error: '暂时取不到验收同步信息' }
    }
  }

  /** 手动操作：只接受此刻确实在对应列表里的编号。 */
  function act(
    dispatchIds: string[],
    missing: string,
    run: (
      store: TaskFileStore,
      current: Awaited<ReturnType<typeof lists>>
    ) => (id: string) => Promise<string | null | undefined>
  ): Promise<SyncActionResult> {
    return exclusive(async () => {
      const result: SyncActionResult = { succeeded: [], failed: [] }
      const store = bound
      const ids = [...new Set(dispatchIds)]
      if (!store || closed || !hostCanAccept(orca)) {
        const reason = hostCanAccept(orca) ? '插件已停用' : OUTDATED_MESSAGE
        return { succeeded: [], failed: ids.map((dispatchId) => ({ dispatchId, reason })) }
      }
      await loadState(store.dataDir)
      const one = run(store, await lists(store))
      for (const dispatchId of ids) {
        const failure = closed || bound !== store ? '插件已停用' : await one(dispatchId)
        if (failure === null) {
          result.succeeded.push(dispatchId)
        } else {
          result.failed.push({ dispatchId, reason: failure ?? missing })
        }
      }
      if (ids.length > 0 && !closed) {
        onChanged()
      }
      return result
    })
  }

  return {
    use: (store) => {
      bound = store
      reader.clear()
    },
    ensureEnabled: async (dataDir) => {
      await loadState(dataDir)
    },
    request,
    status,
    backfill: (dispatchIds) =>
      act(dispatchIds, '这条已不在待补记里', (store, { state, pending }) => async (id) => {
        const pick = pending.find((item) => item.relation.dispatchId === id)
        return pick
          ? writer.record(store.dataDir, state, pick, 'backfill', () => closed || bound !== store)
          : undefined
      }),
    undo: (dispatchIds) =>
      act(dispatchIds, '这条已不在已补记里', (store, { state, backfilled }) => async (id) => {
        if (!backfilled.includes(id)) {
          return undefined
        }
        const { failure, keep } = await writer.revoke(id)
        if (!keep && !closed && bound === store) {
          state.entries[id] = { ...state.entries[id], state: 'undone' }
          await writeSyncState(store.dataDir, state)
        }
        return failure
      }),
    close: () => {
      closed = true
    }
  }
}
