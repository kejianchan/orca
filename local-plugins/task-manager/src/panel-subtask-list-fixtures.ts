// 子任务清单很长时的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import type { Task } from './domain/task-model'
import { subtask, subtaskScenario, task } from './panel-subtasks-fixtures'

/** 17 个子任务、15 个已完成：看折叠、细进度条与窄面板下的一行。 */
const manySubtasks: Task = task({
  key: 'T-3',
  title: '子任务很多的任务',
  priority: 'high',
  status: 'doing',
  assignee: 'Chen',
  subtasks: [
    ...Array.from({ length: 15 }, (_, i) =>
      subtask(i + 1, `做完的第 ${i + 1} 项`, { status: 'done', stage: 'review' })
    ),
    subtask(16, '面板列表过长：默认折叠已结束的部分，并支持按状态筛选与排序', {
      status: 'review',
      stage: 'review',
      assignee: '负责界面与交互细节的前端 Bot'
    }),
    subtask(17, '进度条', { status: 'doing', stage: 'dev', assignee: 'Eve' })
  ]
})

const manyScenario = (plugin: Record<string, unknown>) => {
  const base = subtaskScenario({ expanded: { 'id-T-3': true }, ...plugin })
  return {
    ...base,
    requests: { ...base.requests, 'tasks.list': () => ({ tasks: [manySubtasks] }) }
  }
}

export const subtaskListScenarios = {
  子任务较多: manyScenario({}),
  子任务较多展开: manyScenario({ 'subtasks.closedShown': { 'id-T-3': true } })
}
