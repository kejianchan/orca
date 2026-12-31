// task-plan-review.mjs 的类型（脚本随 task.mjs 复制出去，不能是 TS）。
import type { PlanReview, SubPlanFile, SubStage, SubTask, Task } from '../src/domain/task-model'

type Reviewed = Pick<SubTask, 'planReview'>

export const GATED_STAGES: readonly SubStage[]
export function reviewOf(sub: Reviewed): PlanReview | null
export function sinceOf(value: unknown): string | null
export function isLegacy(sub: SubTask, since: string | null): boolean
export function canDevelop(sub: SubTask, since: string | null): boolean
export function isWebPage(path: string): boolean
export function isPrototype(item: Pick<SubPlanFile, 'kind' | 'path'>): boolean
export function stageRefusal(
  sub: SubTask,
  since: string | null,
  stage: SubStage | null
): string | null
export function statusRefusal(
  task: Task,
  item: Task | SubTask,
  since: string | null,
  status: string
): string | null
export function isOwnerName(name: string): boolean
