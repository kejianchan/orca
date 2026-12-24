// 方案清单与「能不能用系统程序打开」的规则。纯 TS。
import type { SubPlan, SubPlanFile } from './task-model'

/** 脚本等不在其中：点一下不能变成执行。 */
const OPENABLE =
  /[^/\\]\.(?:md|markdown|txt|html|htm|json|yaml|yml|csv|xml|svg|log|sql|png|jpg|jpeg|webp|gif)$/i

export const isOpenablePlanPath = (path: string): boolean => OPENABLE.test(path)

/** 旧的单份登记按一项算（同 bin/task-plan.mjs）。 */
export const planItems = (plan: SubPlan): SubPlanFile[] =>
  plan.files ?? [{ id: 'legacy', kind: 'text', path: plan.path, by: plan.by, at: plan.at }]
