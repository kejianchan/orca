// 状态下拉（带彩色圆点）+ 推进到下一状态的小按钮；任务与子任务共用。
import { Box, IconButton, Row, Select } from 'orca'
import { STATUS_LABELS, TASK_STATUSES, type TaskStatus } from './domain/task-model'
import { STATUS_WIDTH } from './panel-assign'
import { STATUS_TONE } from './panel-card-lines'
import { STATUS_DOT_OPTIONS } from './panel-format'
import { RICH } from './panel-ui'

/** 卡片标题行的小号下拉：色点代替彩色圆点字符。 */
const TONE_OPTIONS = TASK_STATUSES.map((s) => ({
  value: s,
  label: STATUS_LABELS[s],
  tone: STATUS_TONE[s]
}))
const COMPACT_WIDTH = 96

/** 已完成 / 已取消没有下一步；待发布只能点「发版」，也没有。 */
const NEXT_STATUS: Partial<Record<TaskStatus, TaskStatus>> = {
  todo: 'doing',
  doing: 'review',
  review: 'done'
}

export function StatusControl({
  itemKey,
  status,
  onChange,
  compact,
  needsRelease
}: {
  compact?: boolean
  needsRelease?: boolean
  itemKey: string
  status: TaskStatus
  onChange: (status: TaskStatus) => void
}) {
  const next = status === 'review' && needsRelease ? 'release' : NEXT_STATUS[status]
  const small = compact === true && RICH
  const options = (small ? TONE_OPTIONS : STATUS_DOT_OPTIONS).filter(
    (option) => option.value !== 'release' || needsRelease || status === 'release'
  )
  return (
    <Row gap="xs" align="center">
      <Box width={small ? COMPACT_WIDTH : STATUS_WIDTH}>
        <Select
          label={`修改 ${itemKey} 的状态`}
          labelHidden
          value={status}
          options={options}
          {...(small ? { size: 'xs' as const } : {})}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the options are built from TASK_STATUSES, so the emitted value is always a TaskStatus.
          onChange={(value) => onChange(value as TaskStatus)}
        />
      </Box>
      {next ? (
        <IconButton
          icon="next"
          label={`推进到 ${STATUS_LABELS[next]}`}
          tooltip={`推进到 ${STATUS_LABELS[next]}`}
          variant={compact ? 'outline' : 'ghost'}
          size="xs"
          onPress={() => onChange(next)}
        />
      ) : null}
    </Row>
  )
}
