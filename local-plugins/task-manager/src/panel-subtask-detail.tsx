// 子任务详情：标题行（状态、指派与菜单）、描述、进展总览卡，进度 / 方案 / 原型 / 用例 / 记录五个标签页。
import {
  Box,
  Button,
  Callout,
  IconButton,
  Markdown,
  Row,
  Stack,
  Tab,
  Tabs,
  Text,
  read,
  set
} from 'orca'
import { reviewOf } from './domain/plan-review'
import { subtaskDeleteRefusal } from './domain/task-delete'
import type { SubTask, Task } from './domain/task-model'
import { reloadDetailCases } from './panel-acceptance-state'
import { AssignControl, AssignError, ReassignHint, isPicking } from './panel-assign'
import { loadBots } from './panel-assign-state'
import { CancelledSessionList } from './panel-cancelled'
import { MenuButton, MenuRows, type MenuTarget } from './panel-card-menu'
import { RecordLog } from './panel-card-records'
import { PlanReviewBar } from './panel-plan-review'
import { reloadPlan } from './panel-plan-state'
import { loadProgress } from './panel-progress-state'
import { RegistrationNotice } from './panel-registration-notice'
import {
  actionErrorAtom,
  closeDetail,
  detailTabAtom,
  openSubEdit,
  pressDeleteSub,
  refresh
} from './panel-state'
import { StatusControl } from './panel-status'
import { requestSubStatus } from './panel-status-request'
import { CasesTab } from './panel-subtask-cases'
import { DispatchTab } from './panel-subtask-dispatches'
import { SubtaskOverview } from './panel-subtask-overview'
import { PlanTab } from './panel-subtask-plan'
import { PrototypeTab } from './panel-subtask-prototype'
import { SaveNotices, TaskShots } from './panel-task-shots'
import { TitleRow } from './panel-title-row'

export function SubtaskDetail({ task, sub }: { task: Task; sub: SubTask }) {
  const actionError = read(actionErrorAtom)
  const menu: MenuTarget = {
    id: sub.id,
    key: sub.key,
    deleteRefusal: subtaskDeleteRefusal(sub),
    edit: () => openSubEdit(task.id, sub),
    confirmDelete: () => pressDeleteSub(task.id, sub.id)
  }
  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Button size="xs" variant="ghost" onPress={closeDetail}>
          {`‹ 返回 ${task.key}`}
        </Button>
        <IconButton
          icon="refresh"
          label="刷新进度"
          tooltip="刷新"
          variant="ghost"
          size="xs"
          onPress={() => {
            void refresh()
            void loadProgress(task.id)
            void loadBots()
          }}
        />
      </Row>
      <TitleRow itemKey={sub.key} title={sub.title}>
        {isPicking(sub.id) ? null : (
          <StatusControl
            compact
            itemKey={sub.key}
            status={sub.status}
            onChange={(status) => void requestSubStatus(task.id, sub.id, status)}
          />
        )}
        <AssignControl compact task={task} sub={sub} />
        <Box shrink={false}>
          <MenuButton target={menu} />
        </Box>
      </TitleRow>
      <MenuRows target={menu} />
      <ReassignHint task={task} sub={sub} />
      <AssignError id={sub.id} />
      <RegistrationNotice task={task} sub={sub} />
      <CancelledSessionList id={sub.id} status={sub.status} sub />
      <SaveNotices />
      {actionError ? (
        <Callout tone="danger" title="操作失败">
          <Text size="xs">{actionError}</Text>
        </Callout>
      ) : null}
      {sub.description ? (
        <Markdown content={sub.description} />
      ) : (
        <Text size="xs" muted>
          没有描述
        </Text>
      )}
      <TaskShots owner={{ taskId: task.id, subId: sub.id }} shots={sub.shots} />
      <SubtaskOverview task={task} sub={sub} />
      <Tabs
        label="子任务内容"
        value={read(detailTabAtom)}
        onChange={(value) => {
          set(detailTabAtom, value)
          if (value === 'plan' || value === 'prototype') {
            void reloadPlan()
          } else if (value === 'acceptance') {
            void reloadDetailCases()
          }
        }}
      >
        <Tab value="progress" label="进度">
          <DispatchTab task={task} sub={sub} />
        </Tab>
        <Tab value="plan" label="方案">
          <Stack gap="sm">
            <PlanReviewBar task={task} sub={sub} />
            <PlanTab taskId={task.id} sub={sub} />
          </Stack>
        </Tab>
        <Tab value="prototype" label="原型">
          <Stack gap="sm">
            <PlanReviewBar task={task} sub={sub} />
            <PrototypeTab taskId={task.id} sub={sub} />
          </Stack>
        </Tab>
        <Tab value="acceptance" label="用例">
          <CasesTab task={task} sub={sub} />
        </Tab>
        <Tab value="records" label={`记录 ${sub.activity.length}`}>
          <Stack gap="sm">
            <RecordLog id={sub.id} activity={sub.activity} approved={reviewOf(sub)?.approved} />
          </Stack>
        </Tab>
      </Tabs>
    </Stack>
  )
}
