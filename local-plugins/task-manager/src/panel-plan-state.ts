// 子任务「方案」页：按当前登记读取方案正文。
import { atom, plugin, read, update, type PanelContext, type ReadonlyAtom } from 'orca'
import { findSubtask } from './domain/subtask-rules'
import type { SubPlan, SubPlanContent } from './protocol'
import { detailAtom, detailTabAtom, draftAtom, errorText, refresh, tasksAtom } from './panel-state'

const TICK_MS = 1000

/** 按子任务 id 存放；registered 不等于当前登记时一律当没有。plan 为 null 且没有 error = 读取中。 */
export type PlanEntry = { registered: string; plan: SubPlanContent | null; error: string }
export const planAtom = atom<Record<string, PlanEntry>>('subPlans', {})

export const planKey = (plan: SubPlan): string => JSON.stringify([plan.at, plan.path, plan.by])

let visibility: ReadonlyAtom<boolean> | null = null
const loading = new Set<string>()
/** 每个子任务最后一次请求的序号：更早发出的回来得再晚也不写入。 */
const latest = new Map<string, number>()

/** 停在「方案」页时，当前要显示的登记。 */
function shownPlan(): { taskId: string; subId: string; registered: string } | null {
  const detail = read(detailAtom)
  if (!detail || read(draftAtom) || read(detailTabAtom) !== 'plan') {
    return null
  }
  const task = read(tasksAtom).find((t) => t.id === detail.taskId)
  const plan = task && findSubtask(task, detail.subId)?.plan
  return plan ? { ...detail, registered: planKey(plan) } : null
}

async function loadPlan(taskId: string, subId: string, registered: string): Promise<void> {
  const key = `${subId}|${registered}`
  if (loading.has(key)) {
    return
  }
  loading.add(key)
  const seq = (latest.get(subId) ?? 0) + 1
  latest.set(subId, seq)
  const put = (plan: SubPlanContent | null, error: string): void => {
    if (latest.get(subId) === seq) {
      update(planAtom, (map) => ({ ...map, [subId]: { registered, plan, error } }))
    }
  }
  // 同一份登记重读时旧正文留着，不闪占位块。
  const before = read(planAtom)[subId]
  put(before?.registered === registered ? before.plan : null, '')
  try {
    const { plan } = await plugin.request('subtasks.plan', { taskId, subId })
    if (plan && planKey(plan) === registered) {
      put(plan, '')
    } else {
      put(null, '方案刚刚更新过，请重试')
      void refresh()
    }
  } catch (error) {
    put(null, errorText(error))
  } finally {
    loading.delete(key)
  }
}

/** 切到该页、按「重试」时读一次。 */
export async function reloadPlan(): Promise<void> {
  const shown = shownPlan()
  if (shown) {
    await loadPlan(shown.taskId, shown.subId, shown.registered)
  }
}

/** 停在该页时登记换了就读新的；读过（含失败）的不重读。 */
export async function planTick(): Promise<void> {
  if (visibility !== null && !read(visibility)) {
    return
  }
  const shown = shownPlan()
  if (shown && read(planAtom)[shown.subId]?.registered !== shown.registered) {
    await loadPlan(shown.taskId, shown.subId, shown.registered)
  }
}

/** 每次面板运行一次。 */
export function startPlan(ctx: PanelContext): void {
  visibility = ctx.visible
  loading.clear()
  latest.clear()
  const timer = setInterval(() => void planTick(), TICK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
  void refresh().then(() => planTick())
}
