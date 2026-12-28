// 读出取消任务后还在跑的会话：派发记录筛一遍，再用 orca 命令确认并取标题。
import { join } from 'node:path'
import {
  alsoWorkingOn,
  unfinishedDispatches,
  unfinishedHelpers
} from '../domain/cancelled-sessions'
import { toDispatchView, withKnownFollowUps, type DispatchFacts } from '../domain/dispatch-view'
import type { Task } from '../domain/task-model'
import type { CancelledSession } from '../protocol'
import { CACHE_FILE, createQuery, readCache, readRelations } from './dispatch-reader'
import type { RunOrca } from './orca-cli'

const ENDED_STATES = ['succeeded', 'failed', 'circuit_broken', 'stopped', 'cancelled']

const CONCURRENCY = 4

/** 跨请求共用：查询限并发；编排里已查不到的派发记下，不再查。 */
export type CancelledMemory = { gone: Set<string>; limit: <T>(job: () => Promise<T>) => Promise<T> }

export function createCancelledMemory(): CancelledMemory {
  let running = 0
  const waiting: (() => void)[] = []
  return {
    gone: new Set(),
    limit: async (job) => {
      if (running >= CONCURRENCY) {
        // 名额由前一个直接交过来，不会被后来的插队。
        await new Promise<void>((resolve) => waiting.push(resolve))
      } else {
        running += 1
      }
      try {
        return await job()
      } finally {
        const next = waiting.shift()
        if (next) {
          next()
        } else {
          running -= 1
        }
      }
    }
  }
}

export async function readCancelledSessions(options: {
  memory: CancelledMemory
  tasks: readonly Task[]
  task: Task
  subId: string | null
  runOrca: RunOrca
  dataDir: string
  log: (message: string) => void
}): Promise<CancelledSession[]> {
  const { tasks, task, subId, runOrca, dataDir, log, memory } = options
  const cache = await readCache(join(dataDir, CACHE_FILE))
  const relations = withKnownFollowUps(await readRelations(), cache)
  const query = createQuery(runOrca)
  const pending = unfinishedDispatches(task, subId, relations).filter(
    (relation) => !memory.gone.has(relation.dispatchId)
  )
  const found = await Promise.all(
    pending.map(async (relation) => {
      let facts: DispatchFacts = cache[relation.dispatchId] ?? {}
      try {
        facts = await memory.limit(() => query(relation))
        // 查不到状态 = 编排里已经清理掉了。
        if (facts.workerState === undefined) {
          memory.gone.add(relation.dispatchId)
          return null
        }
        if (ENDED_STATES.includes(facts.workerState)) {
          return null
        }
      } catch (error) {
        // 查不了就照样列出：宁可多列，不能漏掉还在跑的。
        log(`确认派发 ${relation.dispatchId} 是否在跑失败：${String(error)}`)
      }
      const view = toDispatchView({ relation, subIds: [], linked: false }, facts)
      return {
        dispatchId: relation.dispatchId,
        title: view.title,
        workspace: view.workspace,
        startedAt: view.startedAt,
        helpers: unfinishedHelpers(relation, relations),
        alsoFor: alsoWorkingOn(relation, relations, tasks, { taskId: task.id, subId })
      }
    })
  )
  return found.filter((session): session is CancelledSession => session !== null)
}
