// worker 各组处理器共用的小工具与依赖。
import type { OrcaWorkerApi } from 'orca/worker'
import type { Task } from './domain/task-model'
import { installCli } from './integration/cli-installer'
import type { RunOrca } from './integration/orca-cli'
import { HandoffError, sendHandoff } from './integration/orca-host-handoff'
import type { OpenFile } from './integration/open-file'
import type { TaskFileStore } from './storage/task-file-store'

/** worker 对外部世界的依赖；测试注入替身，绝不真的执行 orca。 */
export type WorkerDeps = {
  /** 读 Bot 列表、派发状态；发消息走宿主方法 bots.handoff。 */
  runOrca: RunOrca
  /** 插件安装目录（含 bin/task.mjs）。 */
  pluginDir: string
  /** 用系统程序打开文件（看截图）。 */
  openFile: OpenFile
}

export type WorkerContext = {
  orca: OrcaWorkerApi
  /** 每次请求取一次：数据目录随环境变量走。 */
  store: () => TaskFileStore
  changed: (count: number) => void
  /** 后台按验收结论联动一次状态。 */
  link: () => void
  deps: (options?: { timeoutMs?: number }) => WorkerDeps
}

export function fail(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

export function notFound(): Error {
  return fail('not_found', '找不到这条任务，可能已被删除')
}

export function newId(prefix: string, now: number): string {
  return `${prefix}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
}

export function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function findTask(context: WorkerContext, id: string): Promise<Task> {
  const task = (await context.store().read()).tasks.find((t) => t.id === id)
  if (!task) {
    throw notFound()
  }
  return task
}

/** 在锁内改一条任务，保存后推送刷新。 */
export async function mutateTask(
  context: WorkerContext,
  id: string,
  change: (task: Task) => Task
): Promise<Task> {
  const { task, count } = await context.store().transact((data) => {
    const current = data.tasks.find((t) => t.id === id)
    if (!current) {
      throw notFound()
    }
    const next = change(current)
    return {
      data: { ...data, tasks: data.tasks.map((t) => (t.id === id ? next : t)) },
      result: { task: next, count: data.tasks.length }
    }
  })
  context.changed(count)
  return task
}

/** 发 handoff；原始原因只写日志，给面板的是简短中文。 */
export async function handoff(
  orca: OrcaWorkerApi,
  key: string,
  message: { bot: string; title: string; body: string }
): Promise<{ chatId: string }> {
  try {
    return await sendHandoff(orca, message)
  } catch (error) {
    const failure =
      error instanceof HandoffError ? error : new HandoffError('send_failed', reason(error))
    orca.log(`指派 ${key} 给 ${message.bot} 失败（${failure.code}）：${failure.detail}`)
    throw fail(failure.code, failure.message)
  }
}

/** 同步回写脚本；失败只写日志，不影响调用方。 */
export async function syncCli(context: WorkerContext): Promise<void> {
  try {
    await installCli({ pluginDir: context.deps().pluginDir, dataDir: context.store().dataDir })
  } catch (error) {
    context.orca.log(`同步回写命令失败：${reason(error)}`)
  }
}
