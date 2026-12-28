// 验收同步要读的东西：任务、派发记录、交付情况与标题。只读。
// 命令行查询失败同样计入间隔；一轮里连续失败、或有手动操作在等时不再往下查。
import { join } from 'node:path'
import {
  doneDispatchIds,
  lastDone,
  selectDeliveries,
  type Delivery,
  type Pick
} from '../domain/acceptance-sync'
import type { DispatchFacts, Relation } from '../domain/dispatch-view'
import type { SubTask, Task } from '../domain/task-model'
import type { SyncItem } from '../protocol'
import type { TaskFileStore } from '../storage/task-file-store'
import { CACHE_FILE, createQuery, readCache, readRelations } from './dispatch-reader'
import type { RunOrca } from './orca-cli'

/** 还没查到结束时间的派发，最短隔这么久再查。 */
const RECHECK_INTERVAL_MS = 60_000
const MAX_FAILURES = 2

export type Snapshot = {
  tasks: Task[]
  relations: Map<string, Relation>
  deliveries: Map<string, Delivery>
  titles: Map<string, string>
  picks: Map<string, Pick>
}

/** 面板上的一条。 */
export function itemOf(
  snap: Snapshot,
  id: string,
  basis: readonly SubTask[],
  endedAt: number | null
): SyncItem {
  const latest = basis
    .map((sub) => lastDone(sub))
    .filter((done) => done !== null)
    .sort((a, b) => b.at - a.at)[0]
  return {
    dispatchId: id,
    title: snap.titles.get(id) ?? '',
    subtasks: basis.map(({ key, title }) => ({ key, title })),
    endedAt: endedAt === null ? null : new Date(endedAt).toISOString(),
    doneBy: latest?.by ?? ''
  }
}

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export type SnapshotOptions = {
  extra?: readonly string[]
  /** false = 只用已经查到的，不执行命令。 */
  query?: boolean
  /** 兑现后不再等在途的查询，也不再查下一条。 */
  until?: Promise<void>
}

export type SyncReader = {
  snapshot: (store: TaskFileStore, options?: SnapshotOptions) => Promise<Snapshot>
  /** 结束记录里没有标题，列出来的那些才去问。 */
  fillTitles: (snap: Snapshot, ids: readonly string[]) => Promise<void>
  /** 查到新东西就加一。 */
  version: () => number
  clear: () => void
}

export function createSyncReader(
  runOrca: () => RunOrca,
  log: (message: string) => void
): SyncReader {
  /** 结束了的派发查一次就够；其余记下查询时间。 */
  const settled = new Map<string, DispatchFacts>()
  const checked = new Map<string, number>()
  const titleCache = new Map<string, string>()
  const titleFailed = new Map<string, number>()
  let version = 0

  const recent = (times: Map<string, number>, id: string): boolean =>
    Date.now() - (times.get(id) ?? -Infinity) < RECHECK_INTERVAL_MS

  async function snapshot(store: TaskFileStore, options: SnapshotOptions = {}): Promise<Snapshot> {
    const { extra = [], until } = options
    let halted = options.query === false
    const interrupted = until?.then(() => {
      halted = true
      return undefined
    })
    let failures = 0
    const tasks = (await store.read()).tasks
    const relations = new Map((await readRelations()).map((r) => [r.dispatchId, r]))
    const cache = await readCache(join(store.dataDir, CACHE_FILE))
    const query = createQuery(runOrca())
    const ask = async (id: string, relation: Relation): Promise<DispatchFacts | undefined> => {
      try {
        const facts = await query(relation)
        failures = 0
        const gone = facts.workerState === undefined
        if (gone || (facts.workerState === 'succeeded' && facts.completedAt)) {
          settled.set(id, facts)
          version += 1
        } else {
          checked.set(id, Date.now())
        }
        return facts
      } catch (error) {
        failures += 1
        checked.set(id, Date.now())
        log(`验收同步读不到派发 ${id}：${reasonOf(error)}`)
        return undefined
      }
    }
    const deliveries = new Map<string, Delivery>()
    const titles = new Map<string, string>()
    for (const id of new Set([...doneDispatchIds(tasks), ...extra])) {
      const relation = relations.get(id)
      if (!relation) {
        continue
      }
      const final = relation.finalState
      let facts = settled.get(id)
      // 有结束记录和结束时间的不用问 orca。
      const unknown = !final || (final.status === 'completed' && final.endedAt === null)
      if (!facts && unknown && !halted && failures < MAX_FAILURES && !recent(checked, id)) {
        const work = ask(id, relation)
        facts = await (interrupted ? Promise.race([work, interrupted]) : work)
      }
      const completedAt = Date.parse(facts?.completedAt ?? cache[id]?.completedAt ?? '')
      const known = Number.isNaN(completedAt) ? null : completedAt
      if (final) {
        deliveries.set(id, {
          succeeded: final.status === 'completed',
          awaiting: final.awaiting,
          endedAt: final.endedAt ?? known
        })
      } else if (facts) {
        deliveries.set(id, {
          succeeded: facts.workerState === 'succeeded',
          awaiting: facts.awaiting ?? null,
          endedAt: known
        })
      }
      const title = facts?.title || titleCache.get(id) || cache[id]?.title
      if (title) {
        titles.set(id, title)
      }
    }
    return {
      tasks,
      relations,
      deliveries,
      titles,
      picks: selectDeliveries(tasks, relations, deliveries)
    }
  }

  async function fillTitles(snap: Snapshot, ids: readonly string[]): Promise<void> {
    const query = createQuery(runOrca())
    let failures = 0
    for (const id of ids) {
      const relation = snap.relations.get(id)
      if (snap.titles.has(id) || !relation || titleCache.has(id) || recent(titleFailed, id)) {
        continue
      }
      if (failures >= MAX_FAILURES) {
        break
      }
      try {
        const { title = '' } = await query(relation)
        titleCache.set(id, title)
        if (title) {
          version += 1
          snap.titles.set(id, title)
        }
      } catch (error) {
        failures += 1
        titleFailed.set(id, Date.now())
        log(`验收同步读不到派发 ${id} 的标题：${reasonOf(error)}`)
      }
    }
  }

  return {
    snapshot,
    fillTitles,
    version: () => version,
    clear: () => {
      settled.clear()
      checked.clear()
      titleCache.clear()
      titleFailed.clear()
    }
  }
}
