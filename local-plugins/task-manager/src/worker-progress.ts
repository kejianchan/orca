// tasks.progress 处理器。
import { isDispatchId } from './domain/subtask-rules'
import { OPEN_SESSION_MESSAGES } from './domain/open-session-messages'
import type { AcceptanceResult } from './domain/task-model'
import { readAcceptanceResult } from './integration/acceptance-runner'
import { readDispatchProgress } from './integration/dispatch-reader'
import { OpenSessionError, openWorkerSession } from './integration/orca-open-session'
import { fail, findTask, type WorkerContext } from './worker-shared'

const ORCA_QUERY_TIMEOUT_MS = 10_000

export function registerProgressHandlers(context: WorkerContext): void {
  const { orca } = context

  orca.panels.handle('tasks.progress', async ({ taskId }) => {
    const task = await findTask(context, taskId)
    const { dataDir } = context.store()
    const dispatches = await readDispatchProgress({
      task,
      runOrca: context.deps({ timeoutMs: ORCA_QUERY_TIMEOUT_MS }).runOrca,
      dataDir,
      log: (message) => orca.log(message)
    })
    const acceptance: Record<string, AcceptanceResult> = {}
    for (const item of [task, ...(task.subtasks ?? [])]) {
      const result = await readAcceptanceResult({
        dataDir,
        taskId: task.id,
        itemId: item.id,
        acceptance: item.acceptance
      })
      if (result) {
        acceptance[item.id] = result
      }
    }
    return { ...dispatches, acceptance, fetchedAt: new Date().toISOString() }
  })

  orca.panels.handle('dispatches.open', async ({ dispatchId, title }) => {
    if (!isDispatchId(dispatchId)) {
      throw fail('invalid', OPEN_SESSION_MESSAGES.invalid)
    }
    try {
      await openWorkerSession(orca, {
        dispatchId,
        title: typeof title === 'string' ? title : ''
      })
    } catch (error) {
      if (!(error instanceof OpenSessionError)) {
        throw error
      }
      orca.log(`打开派发 ${dispatchId} 的会话失败（${error.code}）：${error.detail}`)
      throw fail(error.code, error.message)
    }
    return { ok: true as const }
  })
}
