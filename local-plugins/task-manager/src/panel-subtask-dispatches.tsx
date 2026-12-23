// 子任务详情的进度页：每条派发一行。
import { Box, Separator, Stack, Text, read } from 'orca'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView } from './protocol'
import { Pill } from './panel-card-lines'
import { DISPATCH_LABELS, activityAge, formatClock, hideHome, shortPath } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import { progressAtom } from './panel-progress-state'

function DispatchItem({ dispatch }: { dispatch: DispatchView }) {
  const { label, tone } = DISPATCH_LABELS[dispatch.state]
  const meta = [
    dispatch.workspace,
    activityAge(dispatch.lastActivity),
    dispatch.reportPath ? `报告：${shortPath(dispatch.reportPath)}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Stack gap="none">
      {/* 灰字靠右；放不下时整体换到第二行。 */}
      <Box direction="row" gap="sm" wrap justify="between">
        <Box direction="row" gap="sm" grow>
          <Box shrink={false}>
            <Pill tone={tone}>{label}</Pill>
          </Box>
          <Box grow minWidth={0}>
            <Text size="xs">{dispatch.title || '（取不到标题）'}</Text>
          </Box>
        </Box>
        {meta ? (
          <Text size="xs" muted>
            {meta}
          </Text>
        ) : null}
      </Box>
      {dispatch.reason ? (
        <Text size="xs" tone="danger">
          {hideHome(dispatch.reason)}
        </Text>
      ) : null}
    </Stack>
  )
}

export function DispatchTab({ task, sub }: { task: Task; sub: SubTask }) {
  const entry = read(progressAtom)[task.id]
  const dispatches = entry?.data?.subtasks[sub.id] ?? []
  return (
    <Stack gap="xs">
      <Box direction="row" gap="sm" wrap justify="between">
        <Text size="xs" weight="semibold">
          {entry?.data ? `派发（${dispatches.length}）` : '派发'}
        </Text>
        {entry?.data ? (
          <Text size="xs" muted>
            {`更新于 ${formatClock(entry.data.fetchedAt)}`}
          </Text>
        ) : null}
      </Box>
      <ProgressNotice taskId={task.id} />
      {!entry ? (
        <Text size="xs" muted>
          正在读取派发进度…
        </Text>
      ) : entry.data && dispatches.length === 0 ? (
        <Text size="xs" muted>
          还没有派发
        </Text>
      ) : null}
      {dispatches.map((dispatch, index) => (
        <Stack key={dispatch.dispatchId} gap="xs">
          {index > 0 ? <Separator /> : null}
          <DispatchItem dispatch={dispatch} />
        </Stack>
      ))}
    </Stack>
  )
}
