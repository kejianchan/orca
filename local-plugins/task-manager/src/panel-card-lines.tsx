// 任务卡片上的胶囊、信息行与进度条。
import { Badge, Box, Progress, Text, read } from 'orca'
import { pendingSubs } from './domain/plan-review'
import { isClosed, type Task, type TaskPriority, type TaskStatus } from './domain/task-model'
import { dueState, overdueDays } from './domain/task-rules'
import { allPassed } from './panel-acceptance'
import { registrationKey } from './panel-progress-state'
import { subtaskCounts } from './panel-format'
import { reviewSinceAtom } from './panel-state'
import { RICH } from './panel-ui'

type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export const STATUS_TONE: Record<TaskStatus, PillTone> = {
  todo: 'neutral',
  doing: 'info',
  review: 'warning',
  release: 'warning',
  done: 'success',
  cancelled: 'neutral'
}
const PRIORITY_TONE: Record<TaskPriority, PillTone> = {
  high: 'danger',
  medium: 'warning',
  low: 'neutral'
}

/** 浅色胶囊；旧版 Orca 退回现有徽标（没有 info 色）。 */
export function Pill({ tone = 'neutral', children }: { tone?: PillTone; children: string }) {
  return RICH ? (
    <Badge appearance="soft" tone={tone}>
      {children}
    </Badge>
  ) : (
    <Badge tone={tone === 'info' ? 'neutral' : tone}>{children}</Badge>
  )
}

export function PriorityPill({ priority, label }: { priority: TaskPriority; label: string }) {
  return <Pill tone={PRIORITY_TONE[priority]}>{label}</Pill>
}

export function DueBadge({ task, day }: { task: Task; day: string }) {
  const state = dueState(task, day)
  if (state === 'overdue') {
    return <Pill tone="danger">{`逾期 ${overdueDays(task, day)} 天`}</Pill>
  }
  if (state === 'today') {
    return <Pill tone="warning">今天到期</Pill>
  }
  return null
}

/** 收起时的灰色信息行；没填的不显示，全没有则整行不显示。 */
export function MetaLine({ task, day }: { task: Task; day: string }) {
  const { source, planDate, dueDate } = task
  const meta: string[] = source ? [`来源 ${source}`] : []
  if (planDate && dueDate) {
    meta.push(`${planDate} → ${dueDate}`)
  } else if (dueDate) {
    meta.push(`截止 ${dueDate}`)
  } else if (planDate) {
    meta.push(`计划 ${planDate}`)
  }
  return meta.length === 0 ? null : (
    <Box direction="row" gap="xs" wrap>
      <Text size="xs" muted>
        {meta.join(' · ')}
      </Text>
      <DueBadge task={task} day={day} />
    </Box>
  )
}

/** 子任务完成情况；没有有效子任务时不显示。 */
export function SubtaskLine({ task }: { task: Task }) {
  const { done, total, review } = subtaskCounts(task)
  if (total === 0) {
    return null
  }
  let text = `${done}/${total}`
  // 待发布时任务已经确认过，卡片另有发版提示。
  if (done === total && !isClosed(task.status) && task.status !== 'release') {
    const ref = task.acceptance
    if (!ref) {
      text += ' · 子任务已全部完成，可确认任务'
    } else if (!allPassed(task.id, registrationKey(ref))) {
      // 只看已读到的执行状态，收起的卡片不为此发请求。
      text += ' · 子任务已全部完成，还差本任务验收'
    }
  } else if (review > 0) {
    text += ` · ${review} 个待验收`
  }
  const pending = pendingSubs(task, read(reviewSinceAtom)).length
  return (
    <Box direction="row" gap="sm" wrap>
      <Box grow width={120}>
        <Progress label={`${task.key} 子任务进度`} labelHidden value={(done / total) * 100} />
      </Box>
      <Text size="xs" muted>
        {text}
      </Text>
      {pending > 0 ? <Pill tone="warning">{`${pending} 个方案待确认`}</Pill> : null}
    </Box>
  )
}
