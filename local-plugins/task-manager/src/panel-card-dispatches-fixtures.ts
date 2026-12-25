// 卡片「派发」页的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import { set } from 'orca'
import { cardTabAtom } from './panel-state'
import { progress, subtaskScenario, view, withSubtasks } from './panel-subtasks-fixtures'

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
const grouped = {
  ...progress,
  subtasks: { 'sub-1': [shared], 'sub-2': [shared, long, old] },
  unclassified: [
    ...progress.unclassified,
    view({
      dispatchId: 'ctx_e',
      title: '排查导出超时并补充大数据量下的分页与重试处理',
      state: 'review'
    })
  ]
}
const flat = { ...progress, subtasks: { 'sub-2': [] }, unclassified: [shared, long, old] }

export const dispatchScenarios = {
  卡片派发页: dispatchScenario('id-T-3', grouped),
  卡片派发页无子任务: dispatchScenario('id-T-5', flat)
}
