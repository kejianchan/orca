// 卡片「派发」页：该任务下的全部派发，平铺一个列表。
import { Stack, Text, read } from 'orca'
import type { Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import { ProgressNotice } from './panel-progress-notice'
import { progressAtom } from './panel-progress-state'
import { DispatchList } from './panel-subtask-dispatches'

/** 关联多个子任务的只留一条，新的在前。 */
function dispatchesOf(task: Task, progress: TaskProgress): DispatchView[] {
  const all = [
    ...(task.subtasks ?? []).flatMap((sub) => progress.subtasks[sub.id] ?? []),
    ...progress.unclassified
  ]
  const unique = new Map(all.map((dispatch) => [dispatch.dispatchId, dispatch]))
  return [...unique.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

export function dispatchTabLabel(task: Task): string {
  const progress = read(progressAtom)[task.id]?.data
  return progress ? `派发 ${dispatchesOf(task, progress).length}` : '派发'
}

export function CardDispatches({ task }: { task: Task }) {
  const entry = read(progressAtom)[task.id]
  const progress = entry?.data
  const dispatches = progress ? dispatchesOf(task, progress) : []
  return (
    <Stack gap="xs">
      <ProgressNotice taskId={task.id} />
      {!entry ? (
        <Text size="xs" muted>
          正在读取派发进度…
        </Text>
      ) : progress && dispatches.length === 0 ? (
        <Text size="xs" muted>
          还没有派发
        </Text>
      ) : null}
      <DispatchList dispatches={dispatches} />
    </Stack>
  )
}
