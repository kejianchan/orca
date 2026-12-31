// worker 各组处理器共用的小工具与依赖。
import { join, resolve } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { AcceptanceRef, Task } from './domain/task-model'
import { evidencePlaces } from './integration/acceptance-projects'
import { installCli } from './integration/cli-installer'
import type { RunOrca } from './integration/orca-cli'
import { HandoffError, sendHandoff } from './integration/orca-host-handoff'
import type { OpenFile } from './integration/open-file'
import { readReviewSince } from './storage/plan-review-store'
import type { TaskFileStore } from './storage/task-file-store'
import { isRecord } from './type-guards'

/** worker 对外部世界的依赖；测试注入替身，绝不真的执行 orca。 */
export type WorkerDeps = {
  /** 读 Bot 列表、会话、派发状态，发打回与验收通过通知；指派走宿主方法 bots.handoff。 */
  runOrca: RunOrca
  /** 插件安装目录（含 bin/task.mjs）。 */
  pluginDir: string
  /** 用系统程序打开文件（截图、方案文件）。 */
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

/** 插件的图片目录由宿主给；旧版 Orca 没有这个方法时返回 null。 */
export async function imagesDir(orca: OrcaWorkerApi): Promise<string | null> {
  if (!orca.host.has('storage.imagesDir')) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: 本机生成的类型还没有这个方法；返回值下面逐项核对。
  const host = orca.host as unknown as { call: (method: string, params: object) => unknown }
  const answer: unknown = await host.call('storage.imagesDir', {})
  return isRecord(answer) && typeof answer.path === 'string' ? answer.path : null
}

/** 指派消息里写的本机绝对路径；不带 file 是那个任务的截图文件夹。 */
function shotPathIn(dataDir: string): (key: string, file?: string) => string {
  return (key, file) => join(resolve(dataDir), 'screenshots', key, file ?? '')
}

/** 指派消息要用的本机信息；items 是这条消息对应的任务或子任务。 */
export async function assignContext(
  dataDir: string,
  bot: string,
  scriptPath: string,
  items: readonly { acceptance?: AcceptanceRef | null }[]
) {
  const evidence = await evidencePlaces(
    dataDir,
    items.map((item) => item.acceptance)
  )
  const planSince = await readReviewSince(dataDir)
  return { bot, scriptPath, shotPath: shotPathIn(dataDir), evidence, planSince }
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
  change: (task: Task) => Task | Promise<Task>
): Promise<Task> {
  const { task, count } = await context.store().transact(async (data) => {
    const current = data.tasks.find((t) => t.id === id)
    if (!current) {
      throw notFound()
    }
    const next = await change(current)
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
