// 卡片「派发」页的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import { set } from 'orca'
import { cardTabAtom } from './panel-state'
import { iso, progress, subtaskScenario, view, withSubtasks } from './panel-subtasks-fixtures'

/** 标签页不持久化，读任务列表时顺手切过去。 */
const dispatchScenario = (taskId: string, result: typeof progress) => {
  const base = subtaskScenario({ expanded: { [taskId]: true } })
  const listed = () => {
    set(cardTabAtom, { [taskId]: 'dispatches' })
    return { tasks: withSubtasks.filter((item) => item.id === taskId) }
  }
  return {
    ...base,
    requests: { ...base.requests, 'tasks.list': listed, 'tasks.progress': () => result }
  }
}

const [shared, long, old] = progress.subtasks['sub-2']
const at = (dispatch: typeof shared, days: number) => ({ ...dispatch, startedAt: iso(days) })
const both = at(shared, -0.1)
const longBoth = at(long, -0.3)
const single = at(old, -0.5)
const loose = at(progress.unclassified[0], -0.2)
const longLoose = at(
  view({
    dispatchId: 'ctx_e',
    title: '排查导出超时并补充大数据量下的分页与重试处理',
    state: 'review'
  }),
  -0.4
)
const mixed = {
  ...progress,
  subtasks: { 'sub-1': [both], 'sub-2': [both, longBoth, single], 'sub-3': [longBoth] },
  unclassified: [loose, longLoose]
}
const flat = { ...progress, subtasks: { 'sub-2': [] }, unclassified: [both, longBoth, single] }

export const dispatchScenarios = {
  卡片派发页: dispatchScenario('id-T-3', mixed),
  卡片派发页无子任务: dispatchScenario('id-T-5', flat)
}
