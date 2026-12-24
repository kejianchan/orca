// task-gate.mjs 里插件后台用到的两个入口的类型（脚本本身随 task.mjs 复制出去，不能是 TS）。
import type { RunRecord } from '../src/integration/acceptance-runs'
import type { AcceptanceRef, Task } from '../src/domain/task-model'

type GateItem = { id: string; acceptance?: AcceptanceRef | null }

/** item 能否改为已完成 / 待发布：能返回 null，否则返回原因。 */
export function checkGate(
  dataDir: string,
  task: GateItem & Partial<Pick<Task, 'key' | 'subtasks'>>,
  item: GateItem
): Promise<string | null>

export function latestRun(
  root: string,
  taskId: string,
  itemId: string,
  acceptance: AcceptanceRef
): Promise<{ record: RunRecord | undefined; lost: boolean }>
