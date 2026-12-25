// 卡片「派发」页：该任务下的全部派发，平铺一个列表。
import { Box, Button, List, ListItem, Separator, Stack, Text, read } from 'orca'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import { DISPATCH_LABELS } from './panel-format'
import { ProgressNotice } from './panel-progress-notice'
import { openDispatch, openErrorAtom, progressAtom } from './panel-progress-state'

const TAG_LENGTH = 12
/** 按钮没有省略样式，按字数截断，全称放悬停提示。 */
const tagText = (title: string): string => {
  const chars = Array.from(title)
  return chars.length > TAG_LENGTH ? `${chars.slice(0, TAG_LENGTH).join('')}…` : title
}

type Item = { dispatch: DispatchView; subs: SubTask[] }

/** 每条派发一项，新的在前；所属子任务按子任务列表顺序。 */
function itemsOf(task: Task, progress: TaskProgress): Item[] {
  const items = new Map<string, Item>()
  const add = (dispatch: DispatchView, subs: SubTask[]): void => {
    const known = items.get(dispatch.dispatchId)?.subs ?? []
    items.set(dispatch.dispatchId, { dispatch, subs: [...known, ...subs] })
  }
  for (const sub of task.subtasks ?? []) {
    for (const dispatch of progress.subtasks[sub.id] ?? []) {
      add(dispatch, [sub])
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

/** 标签是按钮，不能放进同样是按钮的 ListItem，只能并排。 */
function DispatchRow({ dispatch, subs }: Item) {
  const openError = read(openErrorAtom)[dispatch.dispatchId]
  const open = (): void => void openDispatch(dispatch.dispatchId, dispatch.title)
  return (
    <Stack gap="none">
      <Box direction="row" gap="none" align="center" wrap>
        <Box minWidth={0}>
          <List label={`派发 ${dispatch.title || dispatch.dispatchId}`}>
            <ListItem onPress={open}>
              {/* 比标签大一号：按钮的字色和字重改不了，靠字号分主次。 */}
              <Text size="sm">
                {`${DISPATCH_LABELS[dispatch.state].dot} ${dispatch.title || '（取不到标题）'}`}
              </Text>
            </ListItem>
          </List>
        </Box>
        {subs.length > 0 ? (
          // 左边距让换行后的标签文字与标题文字对齐。
          <Box direction="row" gap="xs" paddingX="lg" minWidth={0} wrap>
            {subs.map((sub) => (
              <Box key={sub.id} background="muted" radius="md" shrink={false}>
                <Button size="xs" variant="ghost" tooltip={sub.title} onPress={open}>
                  {tagText(sub.title)}
                </Button>
              </Box>
            ))}
          </Box>
        ) : null}
      </Box>
      {openError ? (
        <Text size="xs" tone="danger">
          {openError}
        </Text>
      ) : null}
    </Stack>
  )
}

export function CardDispatches({ task }: { task: Task }) {
  const entry = read(progressAtom)[task.id]
  const progress = entry?.data
  const items = progress ? itemsOf(task, progress) : []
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
      {/* 分隔线隔开各条，换行的标签看得出属于上面那条。 */}
      <Stack gap="xs">
        {items.map(({ dispatch, subs }, index) => (
          <Stack key={dispatch.dispatchId} gap="xs">
            {index > 0 ? <Separator /> : null}
            <DispatchRow dispatch={dispatch} subs={subs} />
          </Stack>
        ))}
      </Stack>
    </Stack>
  )
}
