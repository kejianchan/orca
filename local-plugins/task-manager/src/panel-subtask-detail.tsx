// 子任务详情：状态与指派、进度 / 记录两个标签、验收、编辑与删除。
import {
  Box,
  Button,
  Callout,
  Heading,
  IconButton,
  Markdown,
  RelativeTime,
  Row,
  Stack,
  Tab,
  Tabs,
  Text,
  read,
  set
} from 'orca'
import {
  STAGE_LABELS,
  STATUS_LABELS,
  SUB_STAGES,
  isSubStage,
  isTaskStatus,
  type SubActivity,
  type SubTask,
  type Task
} from './domain/task-model'
import type { DispatchView } from './protocol'
import { Acceptance } from './panel-acceptance'
import { AssignControl, AssignError, ReassignHint, isPicking } from './panel-assign'
import { DISPATCH_LABELS, activityAge, formatClock, hideHome, shortPath } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import { loadProgress, progressAtom } from './panel-progress-state'
import { loadBots } from './panel-assign-state'
import {
  actionErrorAtom,
  changeSubStatus,
  closeDetail,
  deleteArmAtom,
  detailTabAtom,
  formatDateTime,
  openSubEdit,
  pressDeleteSub,
  refresh
} from './panel-state'
import { StatusControl } from './panel-status'

function stageBar(sub: SubTask): string {
  const current = sub.stage ? SUB_STAGES.indexOf(sub.stage) : -1
  return SUB_STAGES.map((stage, index) => {
    const mark = index < current ? '✓' : index === current ? '●' : '○'
    return `${STAGE_LABELS[stage]} ${mark}`
  }).join(' ─ ')
}

function DispatchItem({ dispatch }: { dispatch: DispatchView }) {
  const { dot, label } = DISPATCH_LABELS[dispatch.state]
  const where = [dispatch.workspace, activityAge(dispatch.lastActivity)].filter(Boolean)
  return (
    <Stack gap="none">
      <Row gap="xs" align="center">
        <Box minWidth={0}>
          <Text size="xs" truncate>
            {`${dot} ${dispatch.title || '（取不到标题）'}`}
          </Text>
        </Box>
        <Box shrink={false}>
          <Text size="xs" muted>
            {`· ${label}`}
          </Text>
        </Box>
      </Row>
      {where.length > 0 ? (
        <Text size="xs" muted truncate>
          {where.join(' · ')}
        </Text>
      ) : null}
      {dispatch.reason ? (
        <Text size="xs" tone="danger">
          {hideHome(dispatch.reason)}
        </Text>
      ) : null}
      {dispatch.reportPath ? (
        <Text size="xs" muted truncate>
          {`报告：${shortPath(dispatch.reportPath)}`}
        </Text>
      ) : null}
    </Stack>
  )
}

function ProgressTab({ task, sub }: { task: Task; sub: SubTask }) {
  const entry = read(progressAtom)[task.id]
  const dispatches = entry?.data?.subtasks[sub.id] ?? []
  const note = sub.progress
  return (
    <Stack gap="sm">
      {sub.status === 'doing' && sub.stage ? <Text size="xs">{stageBar(sub)}</Text> : null}
      {note ? (
        <Stack gap="none">
          <Text size="sm">{`「${note.note}」`}</Text>
          <Text size="xs" muted>
            {`${note.by} · `}
            <RelativeTime at={Date.parse(note.at)} muted />
          </Text>
        </Stack>
      ) : null}
      <ProgressNotice taskId={task.id} />
      <Stack gap="xs">
        <Text size="xs" weight="semibold">
          {entry?.data ? `派发（${dispatches.length}）` : '派发'}
        </Text>
        {!entry ? (
          <Text size="xs" muted>
            正在读取派发进度…
          </Text>
        ) : entry.data && dispatches.length === 0 ? (
          <Text size="xs" muted>
            还没有派发
          </Text>
        ) : null}
        {dispatches.map((dispatch) => (
          <DispatchItem key={dispatch.dispatchId} dispatch={dispatch} />
        ))}
      </Stack>
      <Acceptance task={task} sub={sub} />
      {entry?.data ? (
        <Text size="xs" muted>
          {`更新于 ${formatClock(entry.data.fetchedAt)}`}
        </Text>
      ) : null}
    </Stack>
  )
}

const statusName = (value: string | null): string =>
  isTaskStatus(value) ? STATUS_LABELS[value] : (value ?? '无')
const stageName = (value: string | null): string =>
  isSubStage(value) ? STAGE_LABELS[value] : value || '无'

function recordText(entry: SubActivity): string {
  const change = {
    create: '添加子任务',
    assign: `指派 ${entry.from ?? '无'} → ${entry.to}`,
    status: `状态 ${statusName(entry.from)} → ${statusName(entry.to)}`,
    progress:
      (entry.from ?? '') === entry.to
        ? '更新进展'
        : `阶段 ${stageName(entry.from)} → ${stageName(entry.to)}`
  }[entry.action]
  const note = entry.note ? `（${entry.note}）` : ''
  return `${formatDateTime(entry.at)} · ${entry.by} · ${change}${note}`
}

export function SubtaskDetail({ task, sub }: { task: Task; sub: SubTask }) {
  const armed = read(deleteArmAtom)?.id === sub.id
  const picking = isPicking(sub.id)
  const actionError = read(actionErrorAtom)
  const tab = read(detailTabAtom)
  return (
    <Stack gap="xs">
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
      <Heading level={3}>{`${sub.key} ${sub.title}`}</Heading>
      {sub.description ? (
        <Markdown content={sub.description} />
      ) : (
        <Text size="xs" muted>
          没有描述
        </Text>
      )}
      <Row justify={picking ? 'start' : 'between'} align="center" gap="xs">
        {picking ? null : (
          <StatusControl
            itemKey={sub.key}
            status={sub.status}
            onChange={(status) => void changeSubStatus(task.id, sub.id, status)}
          />
        )}
        <AssignControl task={task} sub={sub} />
      </Row>
      <ReassignHint task={task} sub={sub} />
      <AssignError id={sub.id} />
      {actionError ? (
        <Callout tone="danger" title="操作失败">
          <Text size="xs">{actionError}</Text>
        </Callout>
      ) : null}
      <Tabs label="子任务内容" value={tab} onChange={(value) => set(detailTabAtom, value)}>
        <Tab value="progress" label="进度">
          <ProgressTab task={task} sub={sub} />
        </Tab>
        <Tab value="records" label="记录">
          <Stack gap="xs">
            {sub.activity.map((entry) => (
              // 记录只追加；同一时刻的多条（如同时改状态和阶段）靠动作与前后值区分。
              <Text key={`${entry.at}|${entry.action}|${entry.from}|${entry.to}`} size="xs" muted>
                {recordText(entry)}
              </Text>
            ))}
          </Stack>
        </Tab>
      </Tabs>
      <Row gap="xs" align="center">
        <Button size="xs" variant="outline" icon="edit" onPress={() => openSubEdit(task.id, sub)}>
          编辑
        </Button>
        <Box width={88}>
          <Button
            size="xs"
            variant={armed ? 'solid' : 'outline'}
            tone="danger"
            icon="delete"
            onPress={() => void pressDeleteSub(task.id, sub.id)}
          >
            {armed ? '确认删除' : '删除'}
          </Button>
        </Box>
      </Row>
    </Stack>
  )
}
