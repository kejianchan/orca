// 列表里的一张任务卡片：标题行（含状态、指派与菜单）、收起信息，展开后是概要、进度和标签页。
import {
  Box,
  Button,
  IconButton,
  Markdown,
  Separator,
  Tab,
  Tabs,
  Text,
  read,
  update,
  type OrcaNode
} from 'orca'
import { taskDeleteRefusal } from './domain/task-delete'
import { PRIORITY_LABELS, type Task } from './domain/task-model'
import { Acceptance } from './panel-acceptance'
import { readExpandedCard } from './panel-acceptance-state'
import { AssignControl, AssignError, ReassignHint, isPicking } from './panel-assign'
import { CancelledSessionList } from './panel-cancelled'
import { CardDispatches, dispatchTabLabel } from './panel-card-dispatches'
import { DueBadge, MetaLine, PriorityPill, SubtaskLine } from './panel-card-lines'
import { MenuButton, MenuRows, type MenuTarget } from './panel-card-menu'
import { CardRecords } from './panel-card-records'
import { formatDateTime, subtaskCounts } from './panel-format'
import { toggleCard } from './panel-progress-state'
import { RegistrationNotice } from './panel-registration-notice'
import { ReleaseSkipConfirm, dropReleaseSkip } from './panel-release-skip'
import { cardTabAtom, expandedAtom, openEdit, pressDelete, releaseTask } from './panel-state'
import { StatusControl } from './panel-status'
import { requestStatus } from './panel-status-request'
import { SubtaskSection } from './panel-subtasks'
import { TaskShots } from './panel-task-shots'
import { TitleRow } from './panel-title-row'

function CardTitle({ task }: { task: Task }) {
  const expanded = read(expandedAtom)[task.id] === true
  return (
    <TitleRow
      itemKey={task.key}
      title={task.title}
      badge={<PriorityPill priority={task.priority} label={PRIORITY_LABELS[task.priority]} />}
    >
      {isPicking(task.id) ? null : (
        <StatusControl
          compact
          itemKey={task.key}
          status={task.status}
          needsRelease={task.needsRelease}
          onChange={(status) => void requestStatus(task, status)}
        />
      )}
      <AssignControl compact task={task} />
      {/* 菜单与箭头一起换行，不让箭头单独掉到下一行。 */}
      <Box direction="row" gap="xs" shrink={false}>
        <MenuButton target={menuTarget(task)} />
        <IconButton
          icon={expanded ? 'collapse' : 'expand'}
          label={`${expanded ? '收起' : '展开'} ${task.key}`}
          tooltip={expanded ? '收起详情' : '展开详情'}
          variant="ghost"
          size="xs"
          onPress={() => {
            if (expanded) {
              dropReleaseSkip(task.id)
            }
            toggleCard(task.id)
            readExpandedCard(task.id)
          }}
        />
      </Box>
    </TitleRow>
  )
}

const menuTarget = (task: Task): MenuTarget => ({
  id: task.id,
  key: task.key,
  deleteRefusal: taskDeleteRefusal(task),
  edit: () => openEdit(task),
  confirmDelete: () => pressDelete(task.id)
})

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
        {task.needsRelease ? <Field label="发版" value="需要" /> : null}
      </Box>
      <Separator />
      {task.description ? (
        <Markdown content={task.description} />
      ) : (
        <Text size="xs" muted>
          没有描述
        </Text>
      )}
      <TaskShots owner={{ taskId: task.id, subId: null }} shots={task.shots} />
    </Box>
  )
}

/** 待发布时的登记入口；提示换行，按钮不被挤走。 */
function ReleaseLine({ task }: { task: Task }) {
  if (task.status !== 'release') {
    return null
  }
  return (
    <Box direction="row" gap="sm" align="center">
      <Box grow minWidth={0}>
        <Text size="xs">等你发版，发完点右边登记</Text>
      </Box>
      <Box shrink={false}>
        <Button
          size="xs"
          tooltip="只登记已发版，不会执行发版"
          onPress={() => void releaseTask(task.id)}
        >
          发版
        </Button>
      </Box>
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
        value={read(cardTabAtom)[task.id] ?? 'subtasks'}
        onChange={(value) => update(cardTabAtom, (map) => ({ ...map, [task.id]: value }))}
      >
        <Tab value="subtasks" label={`子任务 ${counts.done}/${counts.total}`}>
          <SubtaskSection task={task} />
        </Tab>
        <Tab value="dispatches" label={dispatchTabLabel(task)}>
          <CardDispatches task={task} />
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
      <CardTitle task={task} />
      <MenuRows target={menuTarget(task)} />
      <ReassignHint task={task} />
      <AssignError id={task.id} />
      <ReleaseLine task={task} />
      <ReleaseSkipConfirm task={task} />
      <RegistrationNotice task={task} />
      <CancelledSessionList id={task.id} status={task.status} />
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
