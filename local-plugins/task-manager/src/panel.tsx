// 任务管理面板：只通过 plugin.request('tasks.*') 访问数据；筛选、排序、逾期统计调用 domain 纯函数。
import {
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  Row,
  Select,
  Skeleton,
  Stack,
  Text,
  plugin,
  read,
  set,
  type PanelContext
} from 'orca'
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Task,
  type TaskStatus
} from './domain/task-model'
import {
  countDue,
  dueState,
  filterTasks,
  overdueDays,
  sortTasks,
  type PriorityFilter,
  type SortKey,
  type StatusFilter
} from './domain/task-rules'
import { FormView } from './panel-form'
import {
  actionErrorAtom,
  changeStatus,
  deleteArmAtom,
  draftAtom,
  expireDeleteArm,
  expandedAtom,
  formatDateTime,
  keywordAtom,
  loadErrorAtom,
  loadedAtom,
  openCreate,
  openEdit,
  pressDelete,
  priorityFilterAtom,
  refresh,
  sortAtom,
  statusFilterAtom,
  tasksAtom,
  toggleExpanded,
  today
} from './panel-state'

const STATUS_FILTER_OPTIONS = [
  { value: 'open', label: '未完成' },
  { value: 'all', label: '全部状态' },
  ...TASK_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] }))
]
const PRIORITY_FILTER_OPTIONS = [
  { value: 'all', label: '全部优先级' },
  ...TASK_PRIORITIES.map((p) => ({ value: p, label: `${PRIORITY_LABELS[p]}优先级` }))
]
const SORT_OPTIONS = [
  { value: 'due', label: '按截止日期' },
  { value: 'priority', label: '按优先级' },
  { value: 'updated', label: '按最近更新' }
]

/** 每次面板运行一次：订阅 worker 推送并拉取列表。 */
export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('tasks.changed', () => void refresh()))
  void refresh()
  expireDeleteArm()
}

const PRIORITY_TONE = { high: 'danger', medium: 'warning', low: undefined } as const
const STATUS_DOT: Record<TaskStatus, string> = {
  todo: '⚪',
  doing: '🔵',
  review: '🟡',
  done: '🟢',
  cancelled: '⚫'
}
const STATUS_DOT_OPTIONS = TASK_STATUSES.map((s) => ({
  value: s,
  label: `${STATUS_DOT[s]} ${STATUS_LABELS[s]}`
}))
/** 「推进到下一状态」快捷操作；已完成 / 已取消没有下一步。 */
const NEXT_STATUS: Partial<Record<TaskStatus, TaskStatus>> = {
  todo: 'doing',
  doing: 'review',
  review: 'done'
}

function DueBadge({ task, day }: { task: Task; day: string }) {
  const state = dueState(task, day)
  if (state === 'overdue') {
    return <Badge tone="danger">{`逾期 ${overdueDays(task, day)} 天`}</Badge>
  }
  if (state === 'today') {
    return <Badge tone="warning">今天到期</Badge>
  }
  return null
}

/** 状态：浮层下拉（带彩色圆点）+ 推进到下一状态的小按钮。 */
function StatusControl({ task }: { task: Task }) {
  const next = NEXT_STATUS[task.status]
  return (
    <Row gap="xs" align="center">
      <Box width={124}>
        <Select
          label={`修改 ${task.key} 的状态`}
          labelHidden
          value={task.status}
          options={STATUS_DOT_OPTIONS}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are built from TASK_STATUSES, so the emitted value is always a TaskStatus.
          onChange={(value) => void changeStatus(task.id, value as TaskStatus)}
        />
      </Box>
      {next ? (
        <IconButton
          icon="next"
          label={`推进到 ${STATUS_LABELS[next]}`}
          tooltip={`推进到 ${STATUS_LABELS[next]}`}
          variant="ghost"
          size="xs"
          onPress={() => void changeStatus(task.id, next)}
        />
      ) : null}
    </Row>
  )
}

function TaskCard({ task, day }: { task: Task; day: string }) {
  const expanded = read(expandedAtom)[task.id] === true
  const armed = read(deleteArmAtom)?.id === task.id
  const meta: string[] = [task.key]
  if (task.source) {
    meta.push(`来源 ${task.source}`)
  }
  if (task.planDate && task.dueDate) {
    meta.push(`计划 ${task.planDate} → 截止 ${task.dueDate}`)
  } else if (task.dueDate) {
    meta.push(`截止 ${task.dueDate}`)
  } else if (task.planDate) {
    meta.push(`计划 ${task.planDate}`)
  }
  meta.push(`更新 ${formatDateTime(task.updatedAt)}`)
  return (
    <Box
      border
      radius="md"
      paddingX="sm"
      paddingY="xs"
      gap="xs"
      direction="column"
      background="card"
    >
      <Row justify="between" align="start" gap="xs">
        <Row gap="xs" align="start">
          <Text
            size="xs"
            weight="semibold"
            tone={PRIORITY_TONE[task.priority]}
            muted={task.priority === 'low'}
          >
            {PRIORITY_LABELS[task.priority]}
          </Text>
          <Text weight="semibold">{task.title}</Text>
        </Row>
        <Row gap="xs" align="center">
          <DueBadge task={task} day={day} />
          <IconButton
            icon={expanded ? 'collapse' : 'expand'}
            label={`${expanded ? '收起' : '展开'} ${task.key}`}
            tooltip={expanded ? '收起详情' : '展开详情'}
            variant="ghost"
            size="xs"
            onPress={() => toggleExpanded(task.id)}
          />
        </Row>
      </Row>
      <Text size="xs" muted>
        {meta.join(' · ')}
      </Text>
      {expanded ? (
        <Stack gap="xs">
          {task.description ? (
            <Markdown content={task.description} />
          ) : (
            <Text size="xs" muted>
              没有描述
            </Text>
          )}
          <Text size="xs" muted>
            {`创建 ${formatDateTime(task.createdAt)} · 更新 ${formatDateTime(task.updatedAt)}`}
          </Text>
        </Stack>
      ) : null}
      <Row justify="between" align="center" gap="xs" wrap>
        <StatusControl task={task} />
        <Row gap="xs" align="center">
          <IconButton
            icon="edit"
            label={`编辑 ${task.key}`}
            tooltip="编辑"
            variant="ghost"
            size="xs"
            onPress={() => openEdit(task)}
          />
          {armed ? (
            <Button
              size="xs"
              variant="solid"
              tone="danger"
              onPress={() => void pressDelete(task.id)}
            >
              确认删除
            </Button>
          ) : (
            <IconButton
              icon="delete"
              label={`删除 ${task.key}`}
              tooltip="删除"
              variant="ghost"
              tone="danger"
              size="xs"
              onPress={() => void pressDelete(task.id)}
            />
          )}
        </Row>
      </Row>
    </Box>
  )
}

function ListView() {
  const tasks = read(tasksAtom)
  const loaded = read(loadedAtom)
  const loadError = read(loadErrorAtom)
  const actionError = read(actionErrorAtom)
  const status = read(statusFilterAtom)
  const priority = read(priorityFilterAtom)
  const sort = read(sortAtom)
  const keyword = read(keywordAtom)
  const day = today()

  const visible = sortTasks(filterTasks(tasks, { status, priority, keyword }), sort)
  const due = countDue(tasks, day)

  let body
  if (!loaded) {
    body = <Skeleton shape="block" lines={3} label="正在读取任务" />
  } else if (loadError) {
    body = (
      <Callout tone="danger" title="任务数据读取失败">
        <Stack gap="xs">
          <Text size="xs">{loadError}</Text>
          <Button size="xs" variant="outline" icon="refresh" onPress={() => void refresh()}>
            重试
          </Button>
        </Stack>
      </Callout>
    )
  } else if (tasks.length === 0) {
    body = (
      <EmptyState
        icon="flag"
        title="还没有任务，点『新建』登记第一条"
        description="登记需求、来源和截止日期，在这里追踪状态与排期。"
      />
    )
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        icon="filter"
        title="没有符合条件的任务"
        description="换个筛选条件或清空搜索试试。"
      />
    )
  } else {
    body = (
      <Stack gap="xs">
        {visible.map((task) => (
          <TaskCard key={task.id} task={task} day={day} />
        ))}
      </Stack>
    )
  }

  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Heading level={3}>任务管理</Heading>
        <Button size="xs" icon="add" onPress={openCreate}>
          新建
        </Button>
      </Row>
      <Row gap="xs" wrap>
        <Select
          label="状态"
          labelHidden
          value={status}
          options={STATUS_FILTER_OPTIONS}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are STATUS_FILTER_OPTIONS, so the emitted value is always a StatusFilter.
          onChange={(value) => set(statusFilterAtom, value as StatusFilter)}
        />
        <Select
          label="优先级"
          labelHidden
          value={priority}
          options={PRIORITY_FILTER_OPTIONS}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are PRIORITY_FILTER_OPTIONS, so the emitted value is always a PriorityFilter.
          onChange={(value) => set(priorityFilterAtom, value as PriorityFilter)}
        />
        <Select
          label="排序"
          labelHidden
          value={sort}
          options={SORT_OPTIONS}
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the Select options are SORT_OPTIONS, so the emitted value is always a SortKey.
          onChange={(value) => set(sortAtom, value as SortKey)}
        />
      </Row>
      <Input
        label="搜索"
        labelHidden
        type="search"
        placeholder="搜索标题 / 来源"
        value={keyword}
        onChange={(value) => set(keywordAtom, value)}
      />
      {loaded && !loadError ? (
        <Row gap="sm" align="center" wrap>
          <Text size="xs" muted>
            {`共 ${visible.length} 条`}
          </Text>
          {due.overdue > 0 ? (
            <Text size="xs" tone="danger" weight="semibold">
              {`逾期 ${due.overdue}`}
            </Text>
          ) : null}
          {due.today > 0 ? (
            <Text size="xs" tone="warning" weight="semibold">
              {`今天到期 ${due.today}`}
            </Text>
          ) : null}
        </Row>
      ) : null}
      {actionError ? (
        <Callout tone="danger" title="操作失败">
          <Text size="xs">{actionError}</Text>
        </Callout>
      ) : null}
      {body}
    </Stack>
  )
}

export default function Panel() {
  const draft = read(draftAtom)
  return draft ? <FormView draft={draft} /> : <ListView />
}
