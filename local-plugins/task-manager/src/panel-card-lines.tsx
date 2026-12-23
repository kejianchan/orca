// 任务卡片上的到期标记与子任务完成情况。
import { Badge, Box, Progress, Row, Text } from 'orca'
import { isClosed, type Task } from './domain/task-model'
import { dueState, overdueDays } from './domain/task-rules'
import { subtaskCounts } from './panel-format'

export function DueBadge({ task, day }: { task: Task; day: string }) {
  const state = dueState(task, day)
  if (state === 'overdue') {
    return <Badge tone="danger">{`逾期 ${overdueDays(task, day)} 天`}</Badge>
  }
  if (state === 'today') {
    return <Badge tone="warning">今天到期</Badge>
  }
  return null
}

/** 有子任务时卡片上的完成情况；全部取消时不显示。 */
export function SubtaskLine({ task }: { task: Task }) {
  const { done, total, review } = subtaskCounts(task)
  if (total === 0) {
    return null
  }
  const text =
    done === total && !isClosed(task.status)
      ? '子任务已全部完成，可确认任务'
      : `子任务 ${done}/${total}${review > 0 ? ` · ${review} 个待验收` : ''}`
  return (
    <Row gap="xs" align="center">
      <Box width={72} shrink={false}>
        <Progress label={`${task.key} 子任务进度`} labelHidden value={(done / total) * 100} />
      </Box>
      <Text size="xs" muted truncate>
        {text}
      </Text>
    </Row>
  )
}
