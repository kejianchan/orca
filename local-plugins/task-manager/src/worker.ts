// worker 只做编排：注册 tasks.* 处理器 -> 调 domain + storage -> 推送 tasks.changed。
import { dirname } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { errorCode } from './type-guards'
import { installCli } from './integration/cli-installer'
import { buildAssignMessage } from './domain/assign-message'
import { LIMITS, isTaskStatus, type Task } from './domain/task-model'
import { applyAssign, applyPatch, createTask, validateInput } from './domain/task-rules'
import { applyRelease } from './domain/task-release'
import { taskDeleteRefusal } from './domain/task-delete'
import { createRunOrca, listBots } from './integration/orca-cli'
import type { Linker } from './integration/acceptance-link'
import { openWithSystem } from './integration/open-file'
import { HandoffError, ORCA_UPDATE_MESSAGE, hostCanHandoff } from './integration/orca-host-handoff'
import { createTaskFileWatcher, type TaskFileWatcher } from './storage/task-file-watcher'
import {
  StoreError,
  createTaskFileStore,
  resolveDataDir,
  type TaskFileStore
} from './storage/task-file-store'
import { createPlanReview, type PlanReviewActions } from './integration/plan-review'
import { ensureReviewSince, readReviewSince } from './storage/plan-review-store'
import { removePlans } from './storage/plan-store'
import { registerAcceptanceHandlers } from './worker-acceptance'
import { registerCancelledHandlers } from './worker-cancelled'
import { registerPlanHandlers } from './worker-plan'
import { registerProgressHandlers } from './worker-progress'
import { createSyncedLinker, recordEnabledTimes, registerSyncHandlers } from './worker-sync'
import {
  cleanStaleUploads,
  registerShotHandlers,
  removeShotsOf,
  savingShots,
  withShots
} from './worker-shots'
import {
  assignContext,
  fail,
  handoff,
  mutateTask,
  newId,
  notFound,
  reason,
  syncCli,
  type WorkerContext,
  type WorkerDeps
} from './worker-shared'
import { registerSubtaskHandlers } from './worker-subtasks'

export type { WorkerDeps } from './worker-shared'

let injected: Partial<WorkerDeps> | null = null

/** 仅测试用：注入 orca 命令执行函数与插件目录；传 null 恢复真实依赖。 */
export function setWorkerDeps(deps: Partial<WorkerDeps> | null): void {
  injected = deps
}

function resolveDeps(options?: { timeoutMs?: number }): WorkerDeps {
  return {
    // worker 运行在 <插件目录>/src/worker.ts，插件目录是上一级。
    pluginDir: injected?.pluginDir ?? dirname(import.meta.dirname),
    runOrca: injected?.runOrca ?? createRunOrca(options),
    openFile: injected?.openFile ?? openWithSystem
  }
}

let watcher: TaskFileWatcher | null = null

let linker: Linker | null = null

let planReview: PlanReviewActions | null = null

/** 仅测试用：等后台联动跑完。 */
export const linkSettled = async (): Promise<void> => linker?.settled()

/** 关闭数据文件监听，等在跑的联动结束。 */
export function deactivate(): Promise<void> | undefined {
  watcher?.close()
  watcher = null
  if (!linker) {
    return undefined
  }
  const closing = Promise.all([linker.close(), planReview?.close()]).then(() => {})
  linker = null
  planReview = null
  return closing
}

async function listTasks(store: TaskFileStore): Promise<{ tasks: Task[]; error?: string }> {
  try {
    return { tasks: (await store.read()).tasks }
  } catch (error) {
    if (error instanceof StoreError) {
      return { tasks: [], error: error.message }
    }
    throw error
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  const post = (count: number): void => {
    watcher?.ensure()
    orca.panels.post('tasks.changed', { count })
  }
  // 面板请求或命令改了数据、标记：刷新面板，再看结论是否要联动状态。
  const changed = (count: number): void => {
    post(count)
    link.request()
    sync.request()
  }

  // 懒读取：激活时不碰数据文件；数据目录（环境变量）变了就换 store、联动和监听。
  let current: TaskFileStore | null = null
  const store = (): TaskFileStore => {
    const dataDir = resolveDataDir()
    if (current?.dataDir !== dataDir) {
      current = createTaskFileStore({ dataDir })
      link.use(current)
      sync.use(current)
      // 外部进程（bin/task.mjs）改了文件时推送刷新；自己的写入按内容比对跳过。
      watcher?.close()
      watcher = createTaskFileWatcher({ store: current, onChange: changed })
      watcher.ensure()
    }
    return current
  }
  const { link, sync } = createSyncedLinker(orca, (options) => resolveDeps(options).runOrca, post)
  linker = link
  store()
  const context: WorkerContext = { orca, store, changed, link: link.request, deps: resolveDeps }
  registerSubtaskHandlers(context)
  planReview = createPlanReview(context)
  registerPlanHandlers(context, planReview)
  registerProgressHandlers(context)
  registerSyncHandlers(context, sync)
  registerAcceptanceHandlers(context)
  registerShotHandlers(context)
  registerCancelledHandlers(context)
  const inflightAssign = new Set<string>()
  // 激活时不写数据目录，否则 orca plugin test / check 也会写到真实数据目录。
  // 回写脚本除指派、子任务与验收设置改动外，启动后第一次读列表时也同步一次：
  // 否则更新插件后，固定位置仍是旧命令。
  let firstSync: Promise<void> | null = null
  let firstCleanup: Promise<void> | null = null

  orca.panels.handle('tasks.list', async () => {
    const listed = store()
    // 启用时间要在同步命令脚本之前记下：新脚本一落地就按它判断老任务。停用后不再写。
    const planReviewSince =
      linker === link
        ? await ensureReviewSince(listed.dataDir).catch((error: unknown) => {
            orca.log(`记录方案确认启用时间失败：${reason(error)}`)
            return null
          })
        : await readReviewSince(listed.dataDir)
    firstSync ??= syncCli(context)
    await firstSync
    firstCleanup ??= cleanStaleUploads(context)
    await firstCleanup
    // 启用时间在第一次读列表时记下；停用后 linker 为空，不再写。
    if (linker === link) {
      await recordEnabledTimes(orca, sync, listed.dataDir)
    }
    // 面板关着时跑完的，不等下一次定时，打开后在这里补改。
    link.request()
    sync.request()
    return { ...(await listTasks(listed)), planReviewSince }
  })

  orca.panels.handle('tasks.create', async (input) => {
    const checked = validateInput(input)
    if (!checked.ok) {
      throw fail('invalid', checked.message)
    }
    const { task, count } = await savingShots(context, (shots) =>
      store().transact(async (data) => {
        const now = Date.now()
        const at = new Date(now).toISOString()
        const fresh = createTask(checked.value, {
          id: newId('t', now),
          seq: data.nextSeq,
          now: at
        })
        const created = await withShots(shots, fresh, fresh, input.shots, at)
        const tasks = [...data.tasks, created]
        return {
          data: { ...data, nextSeq: data.nextSeq + 1, tasks },
          result: { task: created, count: tasks.length }
        }
      })
    )
    changed(count)
    return task
  })

  orca.panels.handle('tasks.update', async ({ id, patch }) => {
    const { task, count } = await savingShots(context, (shots) =>
      store().transact(async (data) => {
        const current = data.tasks.find((t) => t.id === id)
        if (!current) {
          throw notFound()
        }
        const now = new Date().toISOString()
        const applied = applyPatch(current, patch, now)
        if (!applied.ok) {
          throw fail('invalid', applied.message)
        }
        const next = await withShots(shots, current, applied.task, patch.shots, now)
        return {
          data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? next : t)) },
          result: { task: next, count: data.tasks.length }
        }
      })
    )
    changed(count)
    return task
  })

  orca.panels.handle('tasks.setStatus', async ({ id, status }) => {
    if (!isTaskStatus(status)) {
      throw fail('invalid', '状态不正确')
    }
    const { task, count } = await store().transact((data) => {
      const current = data.tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      const applied = applyPatch(current, { status }, new Date().toISOString())
      if (!applied.ok) {
        throw fail('invalid', applied.message)
      }
      return {
        data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? applied.task : t)) },
        result: { task: applied.task, count: data.tasks.length }
      }
    })
    changed(count)
    return task
  })

  // 只登记，不执行任何命令、不发消息。
  orca.panels.handle('tasks.release', ({ id }) =>
    mutateTask(context, id, (current) => {
      const applied = applyRelease(current, new Date().toISOString())
      if (!applied.ok) {
        throw fail('invalid', applied.message)
      }
      return applied.task
    })
  )

  orca.panels.handle('tasks.bots', async () => {
    // 旧版 Orca 没有发消息的宿主方法：列出来也指派不了，直接告诉面板要更新。
    if (!hostCanHandoff(orca)) {
      throw fail('orca_outdated', ORCA_UPDATE_MESSAGE)
    }
    try {
      return { bots: await listBots(resolveDeps().runOrca) }
    } catch (error) {
      throw fail('orca_unavailable', `读取 Bot 列表失败：${reason(error)}`)
    }
  })

  orca.panels.handle('tasks.assign', async ({ id, bot }) => {
    const name = typeof bot === 'string' ? bot.trim() : ''
    if (name === '' || name.length > LIMITS.actor * 2) {
      throw fail('invalid', '请选择要指派的 Bot')
    }
    if (inflightAssign.has(id)) {
      throw fail('busy', '这条任务正在指派中，请稍候')
    }
    inflightAssign.add(id)
    try {
      const current = (await store().read()).tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      // 先看宿主有没有这个方法：没有就不必准备回写脚本，数据一字不动。
      if (!hostCanHandoff(orca)) {
        const error = new HandoffError('orca_outdated', 'host method bots.handoff is missing')
        orca.log(`指派 ${current.key} 给 ${name} 失败：${error.detail}`)
        throw fail(error.code, error.message)
      }
      const deps = resolveDeps()
      let scriptPath: string
      try {
        scriptPath = await installCli({ pluginDir: deps.pluginDir, dataDir: store().dataDir })
      } catch (error) {
        throw fail(
          'cli_install_failed',
          `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`
        )
      }
      const items = current.acceptance ? [current] : (current.subtasks ?? [])
      const context = await assignContext(store().dataDir, name, scriptPath, items)
      const message = buildAssignMessage(current, context)
      const { chatId } = await handoff(orca, current.key, {
        bot: name,
        title: message.subject,
        body: message.body
      })
      // 消息已发出：记录指派。此处失败要明说，避免用户以为没发出去而重复指派。
      try {
        const { task, count } = await store().transact((data) => {
          const latest = data.tasks.find((t) => t.id === id)
          if (!latest) {
            throw notFound()
          }
          const now = new Date().toISOString()
          const assigned = applyAssign(latest, name, now, undefined, chatId)
          return {
            data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? assigned : t)) },
            result: { task: assigned, count: data.tasks.length }
          }
        })
        changed(count)
        return task
      } catch (error) {
        const code = errorCode(error) ?? 'io'
        throw fail(code, `已发给 Bot「${name}」，但记录指派失败：${reason(error)}`)
      }
    } finally {
      inflightAssign.delete(id)
    }
  })

  orca.panels.handle('tasks.delete', async ({ id }) => {
    const { count, subIds, owners } = await store().transact((data) => {
      const current = data.tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      const refusal = taskDeleteRefusal(current)
      if (refusal) {
        throw fail('started', refusal)
      }
      const tasks = data.tasks.filter((t) => t.id !== id)
      const subtasks = current.subtasks ?? []
      const subIds = subtasks.map((sub) => sub.id)
      const owners = [current, ...subtasks].map(({ id, key }) => ({ id, key }))
      return { data: { ...data, tasks }, result: { count: tasks.length, subIds, owners } }
    })
    await removePlans(store().dataDir, subIds, (message) => orca.log(message))
    await removeShotsOf(context, owners)
    changed(count)
    return { ok: true as const }
  })
}
