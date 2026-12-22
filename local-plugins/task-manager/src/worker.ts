// worker 只做编排：注册 tasks.* 处理器 -> 调 domain + storage -> 推送 tasks.changed。
import { dirname } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { errorCode } from './type-guards'
import { installCli } from './integration/cli-installer'
import { buildAssignMessage } from './domain/assign-message'
import { LIMITS, isTaskStatus, type Task } from './domain/task-model'
import { applyAssign, applyPatch, createTask, validateInput } from './domain/task-rules'
import { createRunOrca, listBots, type RunOrca } from './integration/orca-cli'
import {
  HandoffError,
  ORCA_UPDATE_MESSAGE,
  hostCanHandoff,
  sendHandoff
} from './integration/orca-host-handoff'
import { createTaskFileWatcher, type TaskFileWatcher } from './storage/task-file-watcher'
import {
  StoreError,
  createTaskFileStore,
  resolveDataDir,
  type TaskFileStore
} from './storage/task-file-store'

function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function notFound(): Error {
  return fail('not_found', '找不到这条任务，可能已被删除')
}

function newId(now: number): string {
  return `t_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

/** worker 对外部世界的依赖；测试注入替身，绝不真的执行 orca。 */
export type WorkerDeps = {
  /** 只用来读 Bot 列表（`orca bot list`）；发消息走宿主方法 bots.handoff。 */
  runOrca: RunOrca
  /** 插件安装目录（含 bin/task.mjs）。 */
  pluginDir: string
}

let injected: Partial<WorkerDeps> | null = null

/** 仅测试用：注入 orca 命令执行函数与插件目录；传 null 恢复真实依赖。 */
export function setWorkerDeps(deps: Partial<WorkerDeps> | null): void {
  injected = deps
}

function resolveDeps(): WorkerDeps {
  return {
    // worker 运行在 <插件目录>/src/worker.ts，插件目录是上一级。
    pluginDir: injected?.pluginDir ?? dirname(import.meta.dirname),
    runOrca: injected?.runOrca ?? createRunOrca()
  }
}

let watcher: TaskFileWatcher | null = null

/** 关闭数据文件监听。 */
export function deactivate(): void {
  watcher?.close()
  watcher = null
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
  // 懒读取：激活时不碰数据文件。
  const store = createTaskFileStore({ dataDir: resolveDataDir() })

  const changed = (count: number): void => {
    watcher?.ensure()
    orca.panels.post('tasks.changed', { count })
  }

  // 外部进程（bin/task.mjs）改了文件时推送刷新；自己的写入按内容比对跳过。
  watcher?.close()
  watcher = createTaskFileWatcher({ store, onChange: changed })
  watcher.ensure()
  const inflightAssign = new Set<string>()
  // 回写脚本只在指派前复制到数据目录下的固定位置（见 tasks.assign）；激活时不写数据目录，
  // 否则 orca plugin test / check 也会写到真实数据目录。

  orca.panels.handle('tasks.list', () => listTasks(store))

  orca.panels.handle('tasks.create', async (input) => {
    const checked = validateInput(input)
    if (!checked.ok) {
      throw fail('invalid', checked.message)
    }
    const { task, count } = await store.transact((data) => {
      const now = Date.now()
      const created = createTask(checked.value, {
        id: newId(now),
        seq: data.nextSeq,
        now: new Date(now).toISOString()
      })
      const tasks = [...data.tasks, created]
      return {
        data: { ...data, nextSeq: data.nextSeq + 1, tasks },
        result: { task: created, count: tasks.length }
      }
    })
    changed(count)
    return task
  })

  orca.panels.handle('tasks.update', async ({ id, patch }) => {
    const { task, count } = await store.transact((data) => {
      const current = data.tasks.find((t) => t.id === id)
      if (!current) {
        throw notFound()
      }
      const applied = applyPatch(current, patch, new Date().toISOString())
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

  orca.panels.handle('tasks.setStatus', async ({ id, status }) => {
    if (!isTaskStatus(status)) {
      throw fail('invalid', '状态不正确')
    }
    const { task, count } = await store.transact((data) => {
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
      const current = (await store.read()).tasks.find((t) => t.id === id)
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
        scriptPath = await installCli({ pluginDir: deps.pluginDir, dataDir: store.dataDir })
      } catch (error) {
        throw fail(
          'cli_install_failed',
          `准备状态回写命令失败，未发送，任务未改动：${reason(error)}`
        )
      }
      const message = buildAssignMessage(current, { bot: name, scriptPath })
      try {
        await sendHandoff(orca, { bot: name, title: message.subject, body: message.body })
      } catch (error) {
        // 原始原因只写日志；给面板的是简短中文，任务数据不动。
        const failure =
          error instanceof HandoffError ? error : new HandoffError('send_failed', reason(error))
        orca.log(`指派 ${current.key} 给 ${name} 失败（${failure.code}）：${failure.detail}`)
        throw fail(failure.code, failure.message)
      }
      // 消息已发出：记录指派。此处失败要明说，避免用户以为没发出去而重复指派。
      try {
        const { task, count } = await store.transact((data) => {
          const latest = data.tasks.find((t) => t.id === id)
          if (!latest) {
            throw notFound()
          }
          const assigned = applyAssign(latest, name, new Date().toISOString())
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
    const count = await store.transact((data) => {
      if (!data.tasks.some((t) => t.id === id)) {
        throw notFound()
      }
      const tasks = data.tasks.filter((t) => t.id !== id)
      return { data: { ...data, tasks }, result: tasks.length }
    })
    changed(count)
    return { ok: true as const }
  })
}
