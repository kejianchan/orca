// task-gate.mjs 里插件后台用到的入口的类型（脚本本身随 task.mjs 复制出去，不能是 TS）。
import type { RunRecord } from '../src/integration/acceptance-runs'
import type { AcceptanceRef, Task } from '../src/domain/task-model'

type GateItem = { id: string; acceptance?: AcceptanceRef | null }

export type RunEntry = { record?: RunRecord; stamp?: string; request?: unknown }
export type ScanRuns = (root: string) => Promise<RunEntry[]>

export const scanRuns: ScanRuns

export function evidenceRuns(
  runDir: string,
  record: Pick<RunRecord, 'caseName' | 'evidenceRoot'>
): Promise<string[]>

/** item 能否改为已完成 / 待发布：能返回 null，否则返回原因。 */
export function checkGate(
  dataDir: string,
  task: GateItem & Partial<Pick<Task, 'key' | 'subtasks'>>,
  item: GateItem,
  scan?: ScanRuns
): Promise<string | null>

export function latestRun(
  root: string,
  taskId: string,
  itemId: string,
  acceptance: AcceptanceRef,
  scan?: ScanRuns
): Promise<{ record: RunRecord | undefined; lost: boolean }>
