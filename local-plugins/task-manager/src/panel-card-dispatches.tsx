// 卡片「派发」页：按子任务分组的派发，加未归类派发。
import { Box, List, ListItem, Row, Select, Stack, Text, read } from 'orca'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import { DISPATCH_LABELS } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import {
  linkDispatch,
  linkErrorAtom,
  openDispatch,
  openErrorAtom,
  progressAtom
} from './panel-progress-state'

type Group = { sub: SubTask; dispatches: DispatchView[] }

/** 分组按子任务列表的顺序，没有派发的子任务不成组。 */
const groupsOf = (task: Task, progress: TaskProgress): Group[] =>
  (task.subtasks ?? [])
    .map((sub) => ({ sub, dispatches: progress.subtasks[sub.id] ?? [] }))
    .filter((group) => group.dispatches.length > 0)

/** 一条派发归到多个子任务时只算一次。 */
export function dispatchTabLabel(task: Task): string {
  const progress = read(progressAtom)[task.id]?.data
  if (!progress) {
    return '派发'
  }
  const shown = [
    ...groupsOf(task, progress).flatMap((group) => group.dispatches),
    ...progress.unclassified
  ]
  return `派发 ${new Set(shown.map((dispatch) => dispatch.dispatchId)).size}`
}

/** 给了 linkTo（子任务列表）的行右侧带归类下拉；下拉在可点区域之外。 */
function DispatchRow({
  dispatch,
  linkTo
}: {
  dispatch: DispatchView
  linkTo?: { taskId: string; subtasks: SubTask[] }
}) {
  const openError = read(openErrorAtom)[dispatch.dispatchId]
  const linkError = linkTo ? read(linkErrorAtom)[dispatch.dispatchId] : ''
  const title = dispatch.title || '（取不到标题）'
  return (
    <Stack gap="none">
      <Row gap="xs" align="center" justify="between">
        <Box grow minWidth={0}>
          <List label={`派发 ${dispatch.title || dispatch.dispatchId}`}>
            <ListItem onPress={() => void openDispatch(dispatch.dispatchId, dispatch.title)}>
              <Text size="xs" truncate>
                {`${DISPATCH_LABELS[dispatch.state].dot} ${title}`}
              </Text>
            </ListItem>
          </List>
        </Box>
        {linkTo ? (
          <Box width={128} shrink={false}>
            <Select
              label={`把「${title}」归到子任务`}
              labelHidden
              value=""
              placeholder="归到子任务"
              options={linkTo.subtasks.map((sub) => ({
                value: sub.id,
                label: `${sub.key} ${sub.title}`
              }))}
              onChange={(subId) => void linkDispatch(linkTo.taskId, dispatch.dispatchId, subId)}
            />
          </Box>
        ) : null}
      </Row>
      {openError ? (
        <Text size="xs" tone="danger">
          {openError}
        </Text>
      ) : null}
      {linkError ? (
        <Text size="xs" tone="danger">
          {`归类失败：${linkError}`}
        </Text>
      ) : null}
    </Stack>
  )
}

function GroupTitle({ children }: { children: string }) {
  return (
    <Text size="xs" muted weight="semibold" truncate>
      {children}
    </Text>
  )
}

export function CardDispatches({ task }: { task: Task }) {
  const entry = read(progressAtom)[task.id]
  const progress = entry?.data
  const subtasks = task.subtasks ?? []
  const groups = progress ? groupsOf(task, progress) : []
  const unclassified = progress?.unclassified ?? []
  const linkTo = subtasks.length > 0 ? { taskId: task.id, subtasks } : undefined
  return (
    <Stack gap="sm">
      <ProgressNotice taskId={task.id} />
      {!entry ? (
        <Text size="xs" muted>
          正在读取派发进度…
        </Text>
      ) : progress && groups.length === 0 && unclassified.length === 0 ? (
        <Text size="xs" muted>
          还没有派发
        </Text>
      ) : null}
      {groups.map(({ sub, dispatches }) => (
        <Stack key={sub.id} gap="none">
          <GroupTitle>{`${sub.key} ${sub.title}`}</GroupTitle>
          {dispatches.map((dispatch) => (
            <DispatchRow key={dispatch.dispatchId} dispatch={dispatch} />
          ))}
        </Stack>
      ))}
      {unclassified.length > 0 ? (
        <Stack key="unclassified" gap="none">
          {linkTo ? <GroupTitle>{`未归类派发（${unclassified.length}）`}</GroupTitle> : null}
          {/* 行间留缝，相邻的归类下拉不贴边。 */}
          <Stack gap="xs">
            {unclassified.map((dispatch) => (
              <DispatchRow key={dispatch.dispatchId} dispatch={dispatch} linkTo={linkTo} />
            ))}
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  )
}
