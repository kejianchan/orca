// tasks.progress 与 acceptance.run 处理器。
import { findSubtask } from './domain/subtask-rules'
import type { AcceptanceResult } from './domain/task-model'
import {
  AcceptanceError,
  openAcceptanceTerminal,
  readAcceptanceResult
} from './integration/acceptance-runner'
import { readDispatchProgress } from './integration/dispatch-reader'
import { fail, findTask, type WorkerContext } from './worker-shared'

const ORCA_QUERY_TIMEOUT_MS = 10_000

export function registerProgressHandlers(context: WorkerContext): void {
  const { orca } = context

  orca.panels.handle('tasks.progress', async ({ taskId }) => {
    const task = await findTask(context, taskId)
    const dispatches = await readDispatchProgress({
      task,
      runOrca: context.deps({ timeoutMs: ORCA_QUERY_TIMEOUT_MS }).runOrca,
      dataDir: context.store().dataDir,
      log: (message) => orca.log(message)
    })
    const acceptance: Record<string, AcceptanceResult> = {}
    for (const item of [task, ...(task.subtasks ?? [])]) {
      const result = item.acceptance ? await readAcceptanceResult(item.acceptance) : undefined
      if (result) {
        acceptance[item.id] = result
      }
    }
    return { ...dispatches, acceptance, fetchedAt: new Date().toISOString() }
  })

  orca.panels.handle('acceptance.run', async ({ taskId, subId }) => {
    const task = await findTask(context, taskId)
    const item = subId ? findSubtask(task, subId) : task
    if (!item) {
      throw fail('not_found', '找不到这条子任务，可能已被删除')
    }
    if (!item.acceptance) {
      throw fail('no_acceptance', '还没有登记验收用例，请让 Bot 提交代码后登记')
    }
    try {
      return await openAcceptanceTerminal({
        acceptance: item.acceptance,
        key: item.key,
        runOrca: context.deps().runOrca
      })
    } catch (error) {
      if (error instanceof AcceptanceError) {
        throw fail(error.code, error.message)
      }
      throw error
    }
  })
}
