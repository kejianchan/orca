// 卡片「派发」页：该任务下的全部派发，平铺一个列表。
import { Box, List, ListItem, Row, Select, Stack, Text, read } from 'orca'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import { Pill } from './panel-card-lines'
import { DISPATCH_LABELS } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import {
  linkDispatch,
  linkErrorAtom,
  openDispatch,
  openErrorAtom,
  progressAtom
} from './panel-progress-state'

type Item = { dispatch: DispatchView; subKeys: string[] }

/** 每条派发一项，新的在前；编号按子任务列表顺序，未归类的没有编号。 */
function itemsOf(task: Task, progress: TaskProgress): Item[] {
  const items = new Map<string, Item>()
  const add = (dispatch: DispatchView, subKeys: string[]): void => {
    const known = items.get(dispatch.dispatchId)?.subKeys ?? []
    items.set(dispatch.dispatchId, { dispatch, subKeys: [...known, ...subKeys] })
  }
  for (const sub of task.subtasks ?? []) {
    for (const dispatch of progress.subtasks[sub.id] ?? []) {
      add(dispatch, [sub.key])
    }
  }
  for (const dispatch of progress.unclassified) {
    add(dispatch, [])
  }
  return [...items.values()].sort((a, b) =>
    b.dispatch.startedAt.localeCompare(a.dispatch.startedAt)
  )
}

export function dispatchTabLabel(task: Task): string {
  const progress = read(progressAtom)[task.id]?.data
  return progress ? `派发 ${itemsOf(task, progress).length}` : '派发'
}

/** 给了 linkTo（子任务列表）的行右侧带归类下拉；下拉在可点区域之外。 */
function DispatchRow({
  dispatch,
  subKeys,
  linkTo
}: Item & {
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
              {/* 长标题换行，编号标签随后，不被截掉。 */}
              <Box direction="row" gap="xs" wrap>
                <Box minWidth={0}>
                  <Text size="xs">{`${DISPATCH_LABELS[dispatch.state].dot} ${title}`}</Text>
                </Box>
                {subKeys.map((key) => (
                  <Box key={key} shrink={false}>
                    <Pill>{key}</Pill>
                  </Box>
                ))}
              </Box>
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

export function CardDispatches({ task }: { task: Task }) {
  const entry = read(progressAtom)[task.id]
  const progress = entry?.data
  const subtasks = task.subtasks ?? []
  const items = progress ? itemsOf(task, progress) : []
  const linkTo = subtasks.length > 0 ? { taskId: task.id, subtasks } : undefined
  return (
    <Stack gap="sm">
      <ProgressNotice taskId={task.id} />
      {!entry ? (
        <Text size="xs" muted>
          正在读取派发进度…
        </Text>
      ) : progress && items.length === 0 ? (
        <Text size="xs" muted>
          还没有派发
        </Text>
      ) : null}
      {/* 行间留缝，相邻的归类下拉不贴边。 */}
      <Stack gap="xs">
        {items.map(({ dispatch, subKeys }) => (
          <DispatchRow
            key={dispatch.dispatchId}
            dispatch={dispatch}
            subKeys={subKeys}
            linkTo={subKeys.length === 0 ? linkTo : undefined}
          />
        ))}
      </Stack>
    </Stack>
  )
}
