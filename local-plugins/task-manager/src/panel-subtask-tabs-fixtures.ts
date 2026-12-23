// 子任务详情「方案」「用例」页的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import { set } from 'orca'
import { detailTabAtom } from './panel-state'
import {
  casesScenario,
  iso,
  progress,
  registered,
  run,
  subtaskScenario,
  withSubtasks
} from './panel-subtasks-fixtures'

const failedResult = {
  ref: registered.ref,
  products: registered.products,
  status: 'FAIL' as const,
  passed: 1,
  failed: 1,
  expected: 3,
  reasons: ['1 条用例失败'],
  source: 'panel' as const,
  runId: 'run-3',
  finishedAt: iso(0),
  evidenceDir: ''
}
const failed = { ...progress, acceptance: { 'sub-2': failedResult, 'id-T-3': failedResult } }

const detailOf = (subId: string) => ({ detail: { taskId: 'id-T-3', subId } })

/** 标签页不持久化，场景没法预置：读任务列表时顺手切过去。 */
const listOn = (tab: string, tasks: typeof withSubtasks) => () => {
  set(detailTabAtom, tab)
  return { tasks }
}

const planDoc = [
  '# T-3.2 开发进度展示',
  '',
  '## 目标',
  '',
  '在子任务详情里看到派发状态、阶段与**验收结果**，不用切到终端。',
  '',
  '| 部分 | 内容 |',
  '| --- | --- |',
  '| 进度 | 每条派发一行 |',
  '| 用例 | 直接列出，带结论 |',
  '',
  '- 面板可见时每 15 秒刷新',
  '- 路径一律用 `~` 显示'
].join('\n')

const planScenario = () => {
  const plan = {
    path: '/Users/demo/Documents/workspace/demo/feat-task-subtasks/.plan/t-3/spec.md',
    by: 'Chen',
    at: iso(-0.01)
  }
  const tasks = withSubtasks.map((item) => ({
    ...item,
    ...(item.subtasks && {
      subtasks: item.subtasks.map((sub) => (sub.id === 'sub-2' ? { ...sub, plan } : sub))
    })
  }))
  const base = subtaskScenario(detailOf('sub-2'))
  return {
    ...base,
    requests: {
      ...base.requests,
      'tasks.list': listOn('plan', tasks),
      'subtasks.plan': () => ({ plan: { ...plan, content: planDoc, truncated: false } })
    }
  }
}

/** 子任务详情停在「用例」页；sub-1 没有自己的登记，看的是父任务的。 */
const casesTabScenario = (subId: string) => {
  const tasks = withSubtasks.map((item) =>
    item.id === 'id-T-3' ? { ...item, acceptance: registered } : item
  )
  const base = casesScenario(run('failed', ['passed', 'failed', 'not_run'], ['1 条用例失败']))
  return {
    ...base,
    persisted: { plugin: detailOf(subId) },
    requests: {
      ...base.requests,
      'tasks.list': listOn('acceptance', tasks),
      'tasks.progress': () => failed
    }
  }
}

export const subtaskTabScenarios = {
  子任务方案页: planScenario(),
  子任务用例页: casesTabScenario('sub-2'),
  子任务用例页看父任务: casesTabScenario('sub-1')
}
