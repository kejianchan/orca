// 验收同步的执行：对账一轮、手动补记与撤销、给面板的列表。写操作排队执行，同一时间只有一个。
import type { OrcaWorkerApi } from 'orca/worker'
import type { SyncActionResult, SyncStatus } from '../protocol'
import { ensureSyncState, putSyncEntry, settleSyncWrites } from '../storage/dispatch-accept-store'
import type { TaskFileStore } from '../storage/task-file-store'
import {
  FOREIGN_MESSAGE,
  autoDue,
  foreignOrca,
  itemsOf,
  readLists,
  type Lists
} from './acceptance-sync-lists'
import { createSyncReader } from './acceptance-sync-reader'
import { doneOf, mine, rebase, reconcile } from './acceptance-sync-reconcile'
import { createSyncWriter } from './acceptance-sync-writer'
import { OUTDATED_MESSAGE, hostCanAccept } from './orca-host-accept'
import type { RunOrca } from './orca-cli'
import { allSubtasks } from '../domain/acceptance-sync'

export { PLUGIN_ACTOR } from './acceptance-sync-reconcile'

/** 读列表最多等命令行这么久，之后先给已有的，查完再推送。 */
const STATUS_WAIT_MS = 2_000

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
  /** 此后不再开始任何读写，等在途的文件写完。不等在途请求：它回来后什么也不写。 */
  close: () => Promise<void>
}

export function createAcceptanceSync({ orca, runOrca, onChanged }: Options): AcceptanceSync {
  let bound: TaskFileStore | null = null
  let closed = false
  let queued = false
  let tail: Promise<unknown> = Promise.resolve()
  /** 在排队或执行中的手动操作数；有的话对账不再等命令行。 */
  let manual = 0
  let wakeRound = (): void => {}
  const reader = createSyncReader(runOrca, (message) => orca.log(message))
  const writer = createSyncWriter(orca)

  const exclusive = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run)
    tail = next.catch(() => undefined)
    return next
  }

  async function round(store: TaskFileStore): Promise<void> {
    const stopped = (): boolean => closed || bound !== store
    if (stopped() || (await foreignOrca()) || stopped()) {
      return
    }
    const { dataDir } = store
    const state = await ensureSyncState(dataDir)
    if (!hostCanAccept(orca) || stopped()) {
      return
    }
    const until = new Promise<void>((resolve) => {
      if (manual > 0) {
        resolve()
      } else {
        wakeRound = resolve
      }
    })
    const snap = await reader.snapshot(store, { until })
    if (stopped()) {
      return
    }
    let { written, dirty } = await reconcile(dataDir, state, snap, writer, stopped)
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
    if (closed || !bound || queued) {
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

  /** 命令行慢时不让面板干等：超时先给不查命令行的结果，查到新东西再推送。 */
  async function listsSoon(store: TaskFileStore): Promise<Lists> {
    const seen = reader.version()
    const full = readLists(reader, store, true)
    let timer: ReturnType<typeof setTimeout> | undefined
    const soon = await Promise.race([
      full,
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STATUS_WAIT_MS)))
    ]).finally(() => clearTimeout(timer))
    if (soon) {
      return soon
    }
    void full.then(
      () => {
        if (!closed && reader.version() !== seen) {
          onChanged()
        }
      },
      (error: unknown) => orca.log(`验收同步读取失败：${reasonOf(error)}`)
    )
    return readLists(reader, store, false)
  }

  async function status(): Promise<SyncStatus> {
    const empty = { pending: [], backfilled: [] }
    if (!hostCanAccept(orca)) {
      return { state: 'outdated', ...empty }
    }
    const state = writer.denied() ? 'denied' : 'ok'
    if (await foreignOrca()) {
      return { state, ...empty, error: FOREIGN_MESSAGE }
    }
    if (!bound || closed) {
      return { state, ...empty }
    }
    try {
      return { state, ...itemsOf(await listsSoon(bound)) }
    } catch (error) {
      orca.log(`验收同步读取失败：${reasonOf(error)}`)
      return { state, ...empty, error: '暂时取不到验收同步信息' }
    }
  }

  /** 手动操作：只接受此刻确实在对应列表里的编号；已经办好的算成功。不查命令行。 */
  function act(
    dispatchIds: string[],
    missing: string,
    run: (
      store: TaskFileStore,
      current: Lists
    ) => (id: string) => Promise<string | null | undefined>
  ): Promise<SyncActionResult> {
    const ids = [...new Set(dispatchIds)]
    if (ids.length > 0) {
      manual += 1
      wakeRound()
    }
    return exclusive(async () => {
      const result: SyncActionResult = { succeeded: [], failed: [] }
      const store = bound
      const blocked = !hostCanAccept(orca)
        ? OUTDATED_MESSAGE
        : (await foreignOrca())
          ? FOREIGN_MESSAGE
          : !store || closed
            ? '插件已停用'
            : null
      if (blocked !== null || !store) {
        const reason = blocked ?? '插件已停用'
        return { succeeded: [], failed: ids.map((dispatchId) => ({ dispatchId, reason })) }
      }
      await ensureSyncState(store.dataDir)
      const one = run(store, await readLists(reader, store, false))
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
    }).finally(() => {
      if (ids.length > 0) {
        manual -= 1
      }
    })
  }

  return {
    use: (store) => {
      bound = store
      reader.clear()
    },
    ensureEnabled: async (dataDir) => {
      // 等目录判断期间可能已经停用。
      if (!(await foreignOrca()) && !closed) {
        await ensureSyncState(dataDir)
      }
    },
    request,
    status,
    backfill: (dispatchIds) =>
      act(dispatchIds, '这条已不在待补记里', (store, { state, snap, pending }) => async (id) => {
        const pick = pending.find((item) => item.relation.dispatchId === id)
        if (!pick) {
          // 例如请求超时后再点：上一次已经记上了。
          return mine(snap, id) && state.entries[id] ? null : undefined
        }
        return writer.record(
          store.dataDir,
          state,
          pick,
          'backfill',
          () => closed || bound !== store
        )
      }),
    undo: (dispatchIds) =>
      act(dispatchIds, '这条已不在已补记里', (store, { state, snap, backfilled }) => async (id) => {
        if (!backfilled.includes(id)) {
          return state.entries[id]?.state === 'undone' && !mine(snap, id) ? null : undefined
        }
        const { failure, keep } = await writer.revoke(id)
        if (!keep && !closed && bound === store) {
          const entry = state.entries[id]
          const next = { ...entry, doneAt: { ...entry.doneAt }, state: 'undone' as const }
          rebase(next, doneOf(entry, allSubtasks(snap.tasks)))
          await putSyncEntry(store.dataDir, state, id, next)
        }
        return failure
      }),
    close: () => {
      closed = true
      return settleSyncWrites()
    }
  }
}
