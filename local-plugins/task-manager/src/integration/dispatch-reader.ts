// 读派发记录（session-relations.json，只读）与 orca 命令，组装派发进度；结束的派发缓存在数据目录。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  classifyDispatches,
  toDispatchView,
  withKnownFollowUps,
  withOpenReviews,
  type Awaiting,
  type Classified,
  type DispatchFacts,
  type Relation
} from '../domain/dispatch-view'
import type { DispatchView, Task } from '../domain/task-model'
import { DATA_DIR_ENV, resolveDataDir } from '../storage/task-file-store'
import { errorCode, isRecord } from '../type-guards'
import type { RunOrca } from './orca-cli'

export const RELATIONS_ENV = 'ORCA_TASK_MANAGER_RELATIONS_FILE'
export const CACHE_FILE = 'dispatch-cache.json'
const CONCURRENCY = 4
const RECHECK_INTERVAL_MS = 60_000
/** 手动归类派发最近一次查询时间（只在内存里）。 */
const lastChecked = new Map<string, number>()

/** 派发文件在 Orca 用户数据目录，与插件数据目录是否被覆盖无关。 */
export function relationsPath(): string {
  return (
    process.env[RELATIONS_ENV] ||
    join(
      dirname(resolveDataDir({ env: { ...process.env, [DATA_DIR_ENV]: undefined } })),
      'session-relations.json'
    )
  )
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const awaitingOf = (value: unknown): Awaiting | null =>
  value === 'review' || value === 'reply' ? value : null

function toRelation(raw: unknown): Relation | null {
  if (!isRecord(raw) || typeof raw.dispatchId !== 'string' || typeof raw.recordedAt !== 'number') {
    return null
  }
  const final = isRecord(raw.finalState) ? raw.finalState : null
  const status = final?.status
  return {
    dispatchId: raw.dispatchId,
    recordedAt: raw.recordedAt,
    parentOrcaSessionId: text(raw.parentOrcaSessionId),
    childWorkspaceId: text(raw.childWorkspaceId),
    followUpDispatchId: text(raw.followUpDispatchId),
    accepted: isRecord(raw.acceptance) || isRecord(raw.manualState),
    ...(raw.followUpFailed === true ? { followUpFailed: true } : {}),
    ...(raw.reviewDecision === 'changes' || raw.reviewDecision === 'undecided'
      ? { reviewDecision: raw.reviewDecision }
      : {}),
    childSession: isRecord(raw.child) ? text(raw.child.sessionId) : '',
    parentSession: isRecord(raw.parent) ? text(raw.parent.sessionId) : '',
    ...(isRecord(raw.acceptance) ? { acceptedBy: text(raw.acceptance.by) } : {}),
    finalState:
      final && (status === 'completed' || status === 'failed' || status === 'circuit_broken')
        ? {
            status,
            failureReason: text(final.failureReason),
            endedAt: typeof final.endedAt === 'number' ? final.endedAt : null,
            awaiting: awaitingOf(final.awaiting)
          }
        : null
  }
}

/** 文件不存在 = 还没有任何派发；读不了或格式不对抛错。 */
export async function readRelations(): Promise<Relation[]> {
  let raw: string
  try {
    raw = await readFile(relationsPath(), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return []
    }
    throw error
  }
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed) || !Array.isArray(parsed.relations)) {
    throw new Error('派发记录格式不对')
  }
  return parsed.relations
    .map(toRelation)
    .filter((relation): relation is Relation => relation !== null)
}

type Cached = Pick<
  DispatchFacts,
  'title' | 'reportPath' | 'completedAt' | 'workspace' | 'handedOnTo' | 'followUpOf'
>

/** 缓存可随时删；损坏当作空。 */
export async function readCache(path: string): Promise<Record<string, Cached>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    const entries = isRecord(parsed) && isRecord(parsed.dispatches) ? parsed.dispatches : {}
    const out: Record<string, Cached> = {}
    for (const [id, entry] of Object.entries(entries)) {
      if (isRecord(entry) && typeof entry.title === 'string') {
        out[id] = {
          title: entry.title,
          reportPath: text(entry.reportPath),
          workspace: text(entry.workspace),
          handedOnTo: text(entry.handedOnTo),
          followUpOf: text(entry.followUpOf),
          ...(typeof entry.completedAt === 'string' ? { completedAt: entry.completedAt } : {})
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

async function writeCache(dataDir: string, added: Record<string, Cached>): Promise<void> {
  const path = join(dataDir, CACHE_FILE)
  await mkdir(dataDir, { recursive: true })
  const dispatches = { ...(await readCache(path)), ...added }
  const tmp = `${path}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(tmp, `${JSON.stringify({ version: 1, dispatches })}\n`, 'utf8')
  await rename(tmp, path)
}

/** orca 明确说没有这条记录（已被清理）：不算读取失败。 */
const GONE = /(dispatch|run)_not_found|(Dispatch|Run) \S+ was not found/

async function orcaResult(run: RunOrca, args: string[]): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await run(args))
    if (isRecord(parsed) && parsed.ok !== false && isRecord(parsed.result)) {
      return parsed.result
    }
    if (GONE.test(JSON.stringify(parsed))) {
      return null
    }
    throw new Error('orca 返回失败')
  } catch (error) {
    if (error instanceof Error && GONE.test(error.message)) {
      return null
    }
    throw error
  }
}

function taskFacts(row: unknown): DispatchFacts {
  if (!isRecord(row)) {
    return {}
  }
  let result: unknown = null
  try {
    result = JSON.parse(text(row.result))
  } catch {
    // 还没有结果。
  }
  const report = isRecord(result) ? result : {}
  return {
    title: text(row.task_title) || text(row.display_name),
    reportPath: text(report.reportPath),
    awaiting: awaitingOf(report.awaiting),
    ...(text(row.completed_at).includes('T') ? { completedAt: text(row.completed_at) } : {})
  }
}

export function createQuery(run: RunOrca): (relation: Relation) => Promise<DispatchFacts> {
  const runs = new Map<string, Promise<unknown[]>>()
  const tasksOf = (runId: string): Promise<unknown[]> => {
    let pending = runs.get(runId)
    if (!pending) {
      const args = ['orchestration', 'task-list', '--run', runId, '--full', '--json']
      pending = orcaResult(run, args).then((result) => {
        if (result && !Array.isArray(result.tasks)) {
          throw new Error('orca 返回的任务列表格式不对')
        }
        return result && Array.isArray(result.tasks) ? result.tasks : []
      })
      runs.set(runId, pending)
    }
    return pending
  }
  return async (relation) => {
    const args = ['orchestration', 'worker-show', '--dispatch', relation.dispatchId, '--json']
    const worker = await orcaResult(run, args)
    if (!worker) {
      return { title: '' }
    }
    const state = text(worker.state)
    const facts: DispatchFacts = {
      workerState: state,
      lastActivity: text(worker.lastActivity),
      handedOnTo: text(worker.handedOnTo),
      followUpOf: text(worker.followUpOf),
      failureReason: text(worker.failureReason),
      workspace: text(worker.workspace)
    }
    const rows = text(worker.runId) ? await tasksOf(text(worker.runId)) : []
    const row = rows.find((item) => isRecord(item) && item.id === worker.taskId)
    const task = taskFacts(row)
    // 同一任务重派后结果属于最新那次：只有本次成功了才认它的报告和等待类型。
    const succeeded = relation.finalState
      ? relation.finalState.status === 'completed'
      : state === 'succeeded'
    return succeeded
      ? { ...facts, ...task }
      : { ...facts, ...(task.title === undefined ? {} : { title: task.title }) }
  }
}

export async function readDispatchProgress(options: {
  task: Task
  runOrca: RunOrca
  dataDir: string
  log: (message: string) => void
  now?: () => number
}): Promise<{
  subtasks: Record<string, DispatchView[]>
  unclassified: DispatchView[]
  error?: string
}> {
  const { task, runOrca, dataDir, log, now = Date.now } = options
  const checkKey = (id: string): string => `${dataDir}\n${id}`
  const due = (id: string): boolean =>
    now() - (lastChecked.get(checkKey(id)) ?? -Infinity) >= RECHECK_INTERVAL_MS
  const subtasks: Record<string, DispatchView[]> = {}
  for (const sub of task.subtasks ?? []) {
    subtasks[sub.id] = []
  }
  const unclassified: DispatchView[] = []
  let relations: Relation[]
  try {
    relations = await readRelations()
  } catch (error) {
    log(`读取派发记录失败：${String(error)}`)
    return { subtasks, unclassified, error: '暂时取不到派发记录' }
  }
  const cache = await readCache(join(dataDir, CACHE_FILE))
  const facts: Record<string, DispatchFacts> = { ...cache }
  const added: Record<string, Cached> = {}
  const queried = new Set<string>()
  const query = createQuery(runOrca)
  let failure = ''
  const fetch = async ({ relation }: Classified): Promise<void> => {
    const id = relation.dispatchId
    try {
      const found = await query(relation)
      if (cache[id] && relation.finalState) {
        // 复查只为续派；缓存的标题与报告不覆盖。
        if (found.handedOnTo) {
          facts[id] = added[id] = { ...cache[id], handedOnTo: found.handedOnTo }
        }
        return
      }
      facts[id] = found
      if (relation.finalState) {
        const { title = '', reportPath, completedAt, workspace, handedOnTo, followUpOf } = found
        added[id] = { title, reportPath, completedAt, workspace, handedOnTo, followUpOf }
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
  }
  let shown: Classified[]
  // 查到续派会让新的派发归进来，查到没有新的为止。
  for (;;) {
    shown = classifyDispatches(task, withOpenReviews(withKnownFollowUps(relations, facts), facts))
    // 只查没有结束记录或没缓存的；手动归类（含沿续派继承）且还不知道续派的要复查，每条最多每分钟一次。
    const pending = shown.filter(
      ({ relation, linked }) =>
        !queried.has(relation.dispatchId) &&
        (!relation.finalState ||
          !cache[relation.dispatchId] ||
          (linked && !relation.followUpDispatchId && due(relation.dispatchId)))
    )
    if (pending.length === 0) {
      break
    }
    for (const { relation, linked } of pending) {
      queried.add(relation.dispatchId)
      // 未关联时的查询不记，首次关联后能立即复查。
      if (linked) {
        lastChecked.set(checkKey(relation.dispatchId), now())
      }
    }
    const worker = async (): Promise<void> => {
      for (let item = pending.shift(); item; item = pending.shift()) {
        await fetch(item)
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  }
  if (Object.keys(added).length > 0) {
    await writeCache(dataDir, added).catch((error: unknown) =>
      log(`写派发缓存失败：${String(error)}`)
    )
  }
  shown.forEach((item) => {
    const view = toDispatchView(item, facts[item.relation.dispatchId] ?? {})
    if (item.subIds.length === 0) {
      unclassified.push(view)
    }
    for (const subId of item.subIds) {
      subtasks[subId].push(view)
    }
  })
  if (failure) {
    log(`读取派发状态失败：${failure}`)
  }
  return {
    subtasks,
    unclassified,
    ...(failure ? { error: '部分派发信息暂时取不到（orca 命令执行失败）' } : {})
  }
}
