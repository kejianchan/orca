// 状态下拉（带彩色圆点）+ 推进到下一状态的小按钮；任务与子任务共用。
import { Box, IconButton, Row, Select } from 'orca'
import { STATUS_LABELS, type TaskStatus } from './domain/task-model'
import { STATUS_WIDTH } from './panel-assign'
import { STATUS_DOT_OPTIONS } from './panel-format'

/** 已完成 / 已取消没有下一步。 */
const NEXT_STATUS: Partial<Record<TaskStatus, TaskStatus>> = {
  todo: 'doing',
  doing: 'review',
  review: 'done'
}

export function StatusControl({
  itemKey,
  status,
  onChange
}: {
  itemKey: string
  status: TaskStatus
  onChange: (status: TaskStatus) => void
}) {
  const next = NEXT_STATUS[status]
  return (
    <Row gap="xs" align="center">
      <Box width={STATUS_WIDTH}>
        <Select
          label={`修改 ${itemKey} 的状态`}
          labelHidden
          value={status}
          options={STATUS_DOT_OPTIONS}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are built from TASK_STATUSES, so the emitted value is always a TaskStatus.
          onChange={(value) => onChange(value as TaskStatus)}
        />
      </Box>
      {next ? (
        <IconButton
          icon="next"
          label={`推进到 ${STATUS_LABELS[next]}`}
          tooltip={`推进到 ${STATUS_LABELS[next]}`}
          variant="ghost"
          size="xs"
          onPress={() => onChange(next)}
        />
      ) : null}
    </Row>
  )
}
