// cancelled.* 处理器：任务或子任务取消后，列出还在跑的会话，主人确认后逐个停。
import { findSubtask, isDispatchId } from './domain/subtask-rules'
import type { Task } from './domain/task-model'
import { createCancelledMemory, readCancelledSessions } from './integration/cancelled-reader'
import { hostCanStop, sendStop, STOP_OUTDATED } from './integration/orca-host-stop'
import type { CancelledSessions } from './protocol'
import { notFound, reason, type WorkerContext } from './worker-shared'

const ORCA_QUERY_TIMEOUT_MS = 10_000
const NOT_LISTED = '这条会话不在当前列表里，没有停止'

export function registerCancelledHandlers(context: WorkerContext): void {
  const { orca } = context
  /** 宿主回过「没有权限」：之后只给「打开」。 */
  let denied = false
  const memory = createCancelledMemory()
  const stopState = (): CancelledSessions['stop'] =>
    !hostCanStop(orca) ? 'outdated' : denied ? 'denied' : 'ok'

  const list = async (taskId: string, subId: string | null): Promise<CancelledSessions> => {
    const store = context.store()
    const { tasks } = await store.read()
    const task: Task | undefined = tasks.find((t) => t.id === taskId)
    const item = task && subId !== null ? findSubtask(task, subId) : task
    if (!task || !item) {
      throw notFound()
    }
    if (item.status !== 'cancelled') {
      return { stop: stopState(), sessions: [] }
    }
    try {
      const sessions = await readCancelledSessions({
        memory,
        tasks,
        task,
        subId,
        runOrca: context.deps({ timeoutMs: ORCA_QUERY_TIMEOUT_MS }).runOrca,
        dataDir: store.dataDir,
        log: (message) => orca.log(message)
      })
      return { stop: stopState(), sessions }
    } catch (error) {
      orca.log(`读取派发记录失败：${reason(error)}`)
      return { stop: stopState(), sessions: [], error: '暂时取不到派发记录' }
    }
  }

  orca.panels.handle('cancelled.sessions', ({ taskId, subId }) => list(taskId, subId))

  orca.panels.handle('cancelled.stop', async ({ taskId, subId, dispatchId }) => {
    const log = (result: string): void =>
      orca.log(
        `主人停止会话：派发 ${String(dispatchId)}（${taskId}${subId ? `/${subId}` : ''}），结果：${result}`
      )
    // 停之前按最新数据再核对一次：只能停当时列表里的。
    const listed =
      isDispatchId(dispatchId) &&
      (await list(taskId, subId)).sessions.some((s) => s.dispatchId === dispatchId)
    if (!listed) {
      log('拒绝，不在列表里')
      return { ok: false as const, reason: NOT_LISTED }
    }
    if (!hostCanStop(orca)) {
      log('没有停止接口')
      return { ok: false as const, reason: STOP_OUTDATED }
    }
    const answer = await sendStop(orca, dispatchId)
    if (answer.ok) {
      log(`已停止 ${answer.detail}`)
      const { helpersKeptOpen } = answer
      return { ok: true as const, ...(helpersKeptOpen ? { helpersKeptOpen } : {}) }
    }
    denied ||= answer.denied
    log(`没停掉 ${answer.detail}`)
    return { ok: false as const, reason: answer.reason }
  })
}
