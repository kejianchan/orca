// 任务管理面板：只通过 plugin.request('tasks.*') 访问数据；筛选、排序、逾期统计调用 domain 纯函数。
import {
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
  read,
  set,
  type PanelContext
} from 'orca'
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskAssignees,
  type Task
} from './domain/task-model'
import { findSubtask } from './domain/subtask-rules'
import {
  countDue,
  assigneeFilterOf,
  type AssigneeFilter,
  type PriorityFilter,
  type SortKey,
  type StatusFilter
} from './domain/task-rules'
import { Acceptance } from './panel-acceptance'
import { AcceptanceCases } from './panel-acceptance-cases'
import { casesViewAtom, startAcceptance } from './panel-acceptance-state'
import { AcceptanceSettings } from './panel-acceptance-settings'
import { openSettings, settingsAtom, startSettings } from './panel-settings-state'
import { AssignControl, AssignDetails, AssignError, ReassignHint, isPicking } from './panel-assign'
import { DueBadge, SubtaskLine } from './panel-card-lines'
import { FormView } from './panel-form'
import { ProgressNotice } from './panel-progress-notice'
import { startPolling, toggleCard } from './panel-progress-state'
import { loadBots } from './panel-assign-state'
import {
  actionErrorAtom,
  assigneeFilterAtom,
  changeStatus,
  deleteArmAtom,
  detailAtom,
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
  today,
  visibleTasks
} from './panel-state'
import { StatusControl } from './panel-status'
import { SubtaskDetail } from './panel-subtask-detail'
import { SubtaskSection } from './panel-subtasks'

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
  startPolling(ctx)
  startAcceptance(ctx)
  startSettings()
  expireDeleteArm()
  void loadBots()
}

const PRIORITY_TONE = { high: 'danger', medium: 'warning', low: undefined } as const
/** 「指派给」筛选里的 Bot 名：任务里出现过的，加上当前已选的（即使它已无任务）。 */
function isAssigneeFilter(value: string): value is AssigneeFilter {
  return value === 'all' || value === 'unassigned' || value.startsWith('bot:')
}

function assigneeNames(tasks: Task[], selected: AssigneeFilter): string[] {
  const names = new Set<string>()
  for (const t of tasks) {
    for (const bot of taskAssignees(t)) {
      names.add(bot)
    }
  }
  if (selected.startsWith('bot:')) {
    names.add(selected.slice('bot:'.length))
  }
  return [...names].sort()
}

function TaskCard({ task, day }: { task: Task; day: string }) {
  const expanded = read(expandedAtom)[task.id] === true
  const armed = read(deleteArmAtom)?.id === task.id
  const picking = isPicking(task.id)
  const meta: string[] = [task.key]
  if (task.source) {
    meta.push(task.source)
  }
  if (task.planDate && task.dueDate) {
    meta.push(`${task.planDate} → ${task.dueDate}`)
  } else if (task.dueDate) {
    meta.push(`截止 ${task.dueDate}`)
  } else if (task.planDate) {
    meta.push(`计划 ${task.planDate}`)
  }
  return (
    <Box
      border
      radius="md"
      paddingX="sm"
      paddingY="sm"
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
          <Text size="md" weight="semibold">
            {task.title}
          </Text>
        </Row>
        <Row gap="xs" align="center">
          <DueBadge task={task} day={day} />
          <IconButton
            icon={expanded ? 'collapse' : 'expand'}
            label={`${expanded ? '收起' : '展开'} ${task.key}`}
            tooltip={expanded ? '收起详情' : '展开详情'}
            variant="ghost"
            size="xs"
            onPress={() => toggleCard(task.id)}
          />
        </Row>
      </Row>
      <Text size="xs" muted truncate>
        {meta.join(' · ')}
      </Text>
      <SubtaskLine task={task} />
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
          <SubtaskSection task={task} />
          <ProgressNotice taskId={task.id} />
          <Acceptance task={task} />
          <AssignDetails task={task} />
          <Row gap="xs" align="center">
            <Button size="xs" variant="outline" icon="edit" onPress={() => openEdit(task)}>
              编辑
            </Button>
            <Box width={88}>
              <Button
                size="xs"
                variant={armed ? 'solid' : 'outline'}
                tone="danger"
                icon="delete"
                onPress={() => void pressDelete(task.id)}
              >
                {armed ? '确认删除' : '删除'}
              </Button>
            </Box>
          </Row>
        </Stack>
      ) : null}
      <Row justify={picking ? 'start' : 'between'} align="center" gap="xs">
        {picking ? null : (
          <StatusControl
            itemKey={task.key}
            status={task.status}
            onChange={(status) => void changeStatus(task.id, status)}
          />
        )}
        <AssignControl task={task} />
      </Row>
      <ReassignHint task={task} />
      <AssignError id={task.id} />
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
  const assignee = read(assigneeFilterAtom)
  const sort = read(sortAtom)
  const keyword = read(keywordAtom)
  const day = today()

  const visible = visibleTasks()
  const assigneeOptions = [
    { value: 'all', label: '全部指派' },
    { value: 'unassigned', label: '未指派' },
    ...assigneeNames(tasks, assignee).map((name) => ({
      value: assigneeFilterOf(name),
      label: `指派给 ${name}`
    }))
  ]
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
        <Row gap="xs" align="center">
          <IconButton
            icon="settings"
            label="验收设置"
            tooltip="验收设置"
            variant="ghost"
            size="xs"
            onPress={openSettings}
          />
          <Button size="xs" icon="add" onPress={openCreate}>
            新建
          </Button>
        </Row>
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
          label="指派给"
          labelHidden
          value={assignee}
          options={assigneeOptions}
          onChange={(value) => {
            if (isAssigneeFilter(value)) {
              set(assigneeFilterAtom, value)
            }
          }}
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
  const detail = read(detailAtom)
  if (draft) {
    return <FormView draft={draft} />
  }
  const settings = read(settingsAtom)
  if (settings) {
    return <AcceptanceSettings form={settings.form} />
  }
  const view = read(casesViewAtom)
  if (view) {
    const owner = read(tasksAtom).find((t) => t.id === view.taskId)
    const item = owner && view.subId ? findSubtask(owner, view.subId) : undefined
    if (owner && (!view.subId || item)) {
      return <AcceptanceCases task={owner} sub={item} />
    }
  }
  // 任务或子任务已被删掉时退回列表。
  const task = detail ? read(tasksAtom).find((t) => t.id === detail.taskId) : undefined
  const sub = task && detail ? findSubtask(task, detail.subId) : undefined
  return task && sub ? <SubtaskDetail task={task} sub={sub} /> : <ListView />
}
