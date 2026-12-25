// 卡片「子任务」页：清单、添加入口与未归类派发。
import { Box, Button, List, ListItem, Row, Select, Stack, Text, read } from 'orca'
import { subtaskAddRefusal } from './domain/subtask-rules'
import { STAGE_LABELS, STATUS_LABELS, type SubTask, type Task } from './domain/task-model'
import { isReleased } from './domain/task-release'
import type { DispatchView } from './protocol'
import { Pill, STATUS_TONE } from './panel-card-lines'
import { DISPATCH_LABELS, STATUS_DOT, subtaskCounts } from './panel-format'
import { linkDispatch, linkErrorAtom, progressAtom } from './panel-progress-state'
import { openDetail, openSubCreate } from './panel-state'
import { RICH } from './panel-ui'

/** 单独指派 > 跟随父任务 > 未指派。 */
const ownerText = (task: Task, sub: SubTask): string =>
  sub.assignee ?? (task.assignee ? `跟随 ${task.assignee}` : '未指派')

/** 单行紧凑，整行进详情；放不下时阶段和 Bot 小标签换到第二行。 */
function SubtaskRow({ task, sub }: { task: Task; sub: SubTask }) {
  const label = STATUS_LABELS[sub.status]
  return (
    <List label={`子任务 ${sub.key}`}>
      <ListItem onPress={() => openDetail(task.id, sub.id)}>
        <Box direction="row" gap="xs">
          <Box grow minWidth={0} direction="row" gap="sm" wrap>
            <Box shrink={false}>
              <Pill tone={STATUS_TONE[sub.status]}>
                {RICH ? label : `${STATUS_DOT[sub.status]} ${label}`}
              </Pill>
            </Box>
            <Box shrink={false}>
              <Text size="xs" muted>
                {sub.key}
              </Text>
            </Box>
            <Box grow width={120}>
              <Text size="sm" truncate>
                {sub.title}
              </Text>
            </Box>
            <Box direction="row" gap="xs">
              {sub.status === 'doing' && sub.stage ? <Pill>{STAGE_LABELS[sub.stage]}</Pill> : null}
              <Pill>{ownerText(task, sub)}</Pill>
            </Box>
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

function Unclassified({ task, dispatch }: { task: Task; dispatch: DispatchView }) {
  const error = read(linkErrorAtom)[dispatch.dispatchId]
  const subtasks = task.subtasks ?? []
  const title = dispatch.title || '（取不到标题）'
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" justify="between">
        <Box grow minWidth={0}>
          <Text size="xs" truncate>
            {`${DISPATCH_LABELS[dispatch.state].dot} ${title}`}
          </Text>
        </Box>
        {subtasks.length > 0 ? (
          <Box width={128} shrink={false}>
            <Select
              label={`把「${title}」归到子任务`}
              labelHidden
              value=""
              placeholder="归到子任务"
              options={subtasks.map((sub) => ({ value: sub.id, label: `${sub.key} ${sub.title}` }))}
              onChange={(subId) => void linkDispatch(task.id, dispatch.dispatchId, subId)}
            />
          </Box>
        ) : null}
      </Row>
      {error ? (
        <Text size="xs" tone="danger">
          {`归类失败：${error}`}
        </Text>
      ) : null}
    </Stack>
  )
}

export function SubtaskSection({ task }: { task: Task }) {
  const subtasks = task.subtasks ?? []
  const counts = subtaskCounts(task)
  const released = isReleased(task)
  // 灰掉的按钮不显示悬停提示，原因要直接写在卡片上。
  const refusal = released ? null : subtaskAddRefusal(task)
  const reopens = task.status === 'done' || task.status === 'release'
  const unclassified = read(progressAtom)[task.id]?.data?.unclassified ?? []
  return (
    <Stack gap="xs">
      <Box direction="row" gap="xs" justify="end">
        <Box grow minWidth={0}>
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
        </Box>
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
      {subtasks.length > 0 ? (
        <Stack gap="none">
          {subtasks.map((sub) => (
            <SubtaskRow key={sub.id} task={task} sub={sub} />
          ))}
        </Stack>
      ) : null}
      {unclassified.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            {`未归类派发（${unclassified.length}）`}
          </Text>
          {unclassified.map((dispatch) => (
            <Unclassified key={dispatch.dispatchId} task={task} dispatch={dispatch} />
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}
