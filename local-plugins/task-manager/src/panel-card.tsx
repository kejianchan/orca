// 列表里的一张任务卡片：标题行（含状态、指派与菜单）、收起信息，展开后是概要、进度和标签页。
import {
  Box,
  IconButton,
  Markdown,
  Separator,
  Tab,
  Tabs,
  Text,
  atom,
  read,
  update,
  type OrcaNode
} from 'orca'
import { PRIORITY_LABELS, type Task } from './domain/task-model'
import { Acceptance } from './panel-acceptance'
import { AssignControl, AssignError, ReassignHint, isPicking } from './panel-assign'
import { DueBadge, MetaLine, PriorityPill, SubtaskLine } from './panel-card-lines'
import { CardMenuButton, CardMenuRows } from './panel-card-menu'
import { CardRecords } from './panel-card-records'
import { formatDateTime, subtaskCounts } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import { toggleCard } from './panel-progress-state'
import { changeStatus, expandedAtom } from './panel-state'
import { StatusControl } from './panel-status'
import { SubtaskSection } from './panel-subtasks'

/** 每张卡片各记各的标签页；不持久化，重开面板回到子任务。 */
const tabAtom = atom<Record<string, string>>('cardTab', {})

function TitleRow({ task }: { task: Task }) {
  const expanded = read(expandedAtom)[task.id] === true
  return (
    <Box direction="row" gap="xs" wrap justify="between">
      {/* 160 是标题区的起算宽度：放不下时右侧控件整体换到下一行。 */}
      <Box direction="row" gap="xs" grow width={160}>
        <Box shrink={false}>
          <Text size="xs" muted>
            {task.key}
          </Text>
        </Box>
        <Box shrink={false}>
          <PriorityPill priority={task.priority} label={PRIORITY_LABELS[task.priority]} />
        </Box>
        <Box grow minWidth={0}>
          <Text size="sm" weight="semibold">
            {task.title}
          </Text>
        </Box>
      </Box>
      <Box direction="row" gap="xs" wrap>
        {isPicking(task.id) ? null : (
          <StatusControl
            compact
            itemKey={task.key}
            status={task.status}
            onChange={(status) => void changeStatus(task.id, status)}
          />
        )}
        <AssignControl compact task={task} />
        {/* 菜单与箭头一起换行，不让箭头单独掉到下一行。 */}
        <Box direction="row" gap="xs" shrink={false}>
          <CardMenuButton task={task} />
          <IconButton
            icon={expanded ? 'collapse' : 'expand'}
            label={`${expanded ? '收起' : '展开'} ${task.key}`}
            tooltip={expanded ? '收起详情' : '展开详情'}
            variant="ghost"
            size="xs"
            onPress={() => toggleCard(task.id)}
          />
        </Box>
      </Box>
    </Box>
  )
}

function Field({ label, value, children }: { label: string; value: string; children?: OrcaNode }) {
  return (
    <Box direction="row" gap="xs" wrap>
      <Text size="xs" muted>
        {`${label}：`}
      </Text>
      <Text size="xs">{value}</Text>
      {children}
    </Box>
  )
}

function Summary({ task, day }: { task: Task; day: string }) {
  return (
    <Box background="muted" radius="md" padding="sm" gap="sm">
      <Box columns={2} gap="xs">
        {task.source ? <Field label="来源" value={task.source} /> : null}
        {task.planDate ? <Field label="计划" value={task.planDate} /> : null}
        {task.dueDate ? (
          <Field label="截止" value={task.dueDate}>
            <DueBadge task={task} day={day} />
          </Field>
        ) : null}
        <Field label="创建" value={formatDateTime(task.createdAt)} />
        <Field label="更新" value={formatDateTime(task.updatedAt)} />
      </Box>
      <Separator />
      {task.description ? (
        <Markdown content={task.description} />
      ) : (
        <Text size="xs" muted>
          没有描述
        </Text>
      )}
    </Box>
  )
}

function Details({ task, day }: { task: Task; day: string }) {
  const counts = subtaskCounts(task)
  return (
    <>
      <Summary task={task} day={day} />
      <SubtaskLine task={task} />
      <Tabs
        label={`${task.key} 详情`}
        value={read(tabAtom)[task.id] ?? 'subtasks'}
        onChange={(value) => update(tabAtom, (map) => ({ ...map, [task.id]: value }))}
      >
        <Tab value="subtasks" label={`子任务 ${counts.done}/${counts.total}`}>
          <SubtaskSection task={task} />
          <ProgressNotice taskId={task.id} />
        </Tab>
        <Tab value="acceptance" label="验收">
          <Acceptance task={task} />
        </Tab>
        <Tab value="records" label={`记录 ${task.activity.length}`}>
          <CardRecords task={task} />
        </Tab>
      </Tabs>
    </>
  )
}

export function TaskCard({ task, day }: { task: Task; day: string }) {
  const expanded = read(expandedAtom)[task.id] === true
  return (
    <Box border radius="md" padding="sm" gap="sm" background="card">
      <TitleRow task={task} />
      <CardMenuRows task={task} />
      <ReassignHint task={task} />
      <AssignError id={task.id} />
      {expanded ? (
        <Details task={task} day={day} />
      ) : (
        <>
          <MetaLine task={task} day={day} />
          <SubtaskLine task={task} />
        </>
      )}
    </Box>
  )
}
