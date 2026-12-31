// 卡片「子任务」页：状态筛选、清单与添加入口。
import { Box, Button, List, ListItem, Stack, Text, read, update } from 'orca'
import { isViolation, pendingSubs } from './domain/plan-review'
import { subtaskAddRefusal } from './domain/subtask-rules'
import { STATUS_LABELS, isClosed, type SubTask, type Task } from './domain/task-model'
import { isReleased } from './domain/task-release'
import { Pill, STATUS_TONE } from './panel-card-lines'
import { STATUS_DOT, sortSubtasks, subtaskCounts } from './panel-format'
import {
  closedShownAtom,
  openDetail,
  openSubCreate,
  reviewSinceAtom,
  subtaskFilterAtom,
  toggleClosedShown,
  type SubtaskFilter
} from './panel-state'
import { RICH } from './panel-ui'

/** 单独指派 > 跟随父任务 > 未指派。 */
const ownerText = (task: Task, sub: SubTask): string =>
  sub.assignee ?? (task.assignee ? `跟随 ${task.assignee}` : '未指派')

/** 方案没确认就进了开发、或在等确认时，换掉状态标签。 */
function RowPill({ task, sub }: { task: Task; sub: SubTask }) {
  const since = read(reviewSinceAtom)
  if (isViolation(sub, since)) {
    return <Pill tone="danger">方案未确认</Pill>
  }
  if (pendingSubs(task, since).includes(sub)) {
    return <Pill tone="warning">方案待确认</Pill>
  }
  const label = STATUS_LABELS[sub.status]
  return (
    <Pill tone={STATUS_TONE[sub.status]}>
      {RICH ? label : `${STATUS_DOT[sub.status]} ${label}`}
    </Pill>
  )
}

/** 固定一行（标题截断），整行进详情。 */
function SubtaskRow({ task, sub }: { task: Task; sub: SubTask }) {
  return (
    <List label={`子任务 ${sub.key}`}>
      <ListItem onPress={() => openDetail(task.id, sub.id)}>
        <Box direction="row" gap="xs">
          <Box shrink={false}>
            <Text size="xs" muted>
              {sub.key}
            </Text>
          </Box>
          <Box grow minWidth={0}>
            <Text size="sm" truncate>
              {sub.title}
            </Text>
          </Box>
          <Box shrink={false}>
            <RowPill task={task} sub={sub} />
          </Box>
          {/* 负责人名字长时也截断，给标题留位置。 */}
          <Box shrink={false} maxWidth="35%">
            <Text size="xs" muted truncate>
              {ownerText(task, sub)}
            </Text>
          </Box>
          <Box shrink={false}>
            <Text size="sm" muted>
              ›
            </Text>
          </Box>
        </Box>
      </ListItem>
    </List>
  )
}

function FilterButtons({ task }: { task: Task }) {
  const total = task.subtasks?.length ?? 0
  const { open } = subtaskCounts(task)
  const selected = read(subtaskFilterAtom)[task.id] ?? 'all'
  const options: { value: SubtaskFilter; label: string }[] = [
    { value: 'all', label: `全部 ${total}` },
    { value: 'open', label: `未完成 ${open}` },
    { value: 'closed', label: `已完成 ${total - open}` }
  ]
  return (
    <Box direction="row">
      {options.map((option) => (
        <Button
          key={option.value}
          size="xs"
          variant={option.value === selected ? 'solid' : 'ghost'}
          onPress={() => update(subtaskFilterAtom, (map) => ({ ...map, [task.id]: option.value }))}
        >
          {option.label}
        </Button>
      ))}
    </Box>
  )
}

const rows = (task: Task, subtasks: SubTask[]) =>
  subtasks.length > 0 ? (
    <Stack gap="none">
      {subtasks.map((sub) => (
        <SubtaskRow key={sub.id} task={task} sub={sub} />
      ))}
    </Stack>
  ) : null

/** 「全部」下已结束的收在底部一行里；另两个筛选直接列出。 */
function SubtaskList({ task }: { task: Task }) {
  const sorted = sortSubtasks(task.subtasks ?? [])
  const filter = read(subtaskFilterAtom)[task.id] ?? 'all'
  const open = sorted.filter((sub) => !isClosed(sub.status))
  const closed = sorted.filter((sub) => isClosed(sub.status))
  if (filter !== 'all') {
    const shown = filter === 'open' ? open : closed
    return shown.length > 0 ? (
      rows(task, shown)
    ) : (
      <Text size="xs" muted>
        {filter === 'open' ? '没有未完成的子任务' : '还没有已完成的子任务'}
      </Text>
    )
  }
  const expanded = read(closedShownAtom)[task.id] === true
  const cancelled = closed.filter((sub) => sub.status === 'cancelled').length
  const note = cancelled > 0 ? `（含已取消 ${cancelled} 个）` : ''
  return (
    <Stack gap="xs">
      {rows(task, open)}
      {closed.length > 0 ? (
        <Button size="xs" variant="ghost" onPress={() => toggleClosedShown(task.id)}>
          {`已完成 ${closed.length} 个${note} ${expanded ? '▾' : '▸'}`}
        </Button>
      ) : null}
      {expanded ? rows(task, closed) : null}
    </Stack>
  )
}

export function SubtaskSection({ task }: { task: Task }) {
  const hasSubtasks = (task.subtasks?.length ?? 0) > 0
  const counts = subtaskCounts(task)
  const released = isReleased(task)
  // 灰掉的按钮不显示悬停提示，原因要直接写在卡片上。
  const refusal = released ? null : subtaskAddRefusal(task)
  const reopens = task.status === 'done' || task.status === 'release'
  return (
    <Stack gap="xs">
      {/* 提示单独成行，不挤筛选那一行。 */}
      {task.status === 'done' && counts.open > 0 ? (
        <Text size="xs" tone="warning">
          {`还有 ${counts.open} 个子任务未完成`}
        </Text>
      ) : null}
      {refusal ? (
        <Text size="xs" muted>
          {refusal}
        </Text>
      ) : null}
      <Box direction="row" gap="xs" justify={hasSubtasks ? 'between' : 'end'}>
        {hasSubtasks ? <FilterButtons task={task} /> : null}
        {released ? null : (
          <Button
            size="xs"
            variant="outline"
            icon="add"
            disabled={refusal !== null}
            tooltip={refusal ?? (reopens ? '添加子任务，任务会自动改回进行中' : '添加子任务')}
            onPress={() => openSubCreate(task.id)}
          >
            添加
          </Button>
        )}
      </Box>
      {hasSubtasks ? <SubtaskList task={task} /> : null}
    </Stack>
  )
}
