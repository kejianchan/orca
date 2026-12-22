// 卡片展开区里的子任务清单、添加入口与未归类派发。
import { Box, Button, List, ListItem, Row, Select, Stack, Text, read } from 'orca'
import { STAGE_LABELS, isClosed, type SubTask, type Task } from './domain/task-model'
import type { DispatchView } from './protocol'
import { DISPATCH_LABELS, STATUS_DOT, subtaskCounts } from './panel-format'
import { linkDispatch, linkErrorAtom, progressAtom } from './panel-progress-state'
import { openDetail, openSubCreate } from './panel-state'

/** 负责人：单独指派 > 跟随父任务 > 未指派；进行中且有阶段时后面带阶段。 */
function ownerText(task: Task, sub: SubTask): string {
  const owner = sub.assignee ?? (task.assignee ? `跟随 ${task.assignee}` : '未指派')
  return sub.status === 'doing' && sub.stage ? `${owner} · ${STAGE_LABELS[sub.stage]}` : owner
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
  const closed = isClosed(task.status)
  const unclassified = read(progressAtom)[task.id]?.data?.unclassified ?? []
  return (
    <Stack gap="xs">
      <Row justify="between" align="center">
        <Text size="xs" weight="semibold">
          {subtasks.length > 0 ? `子任务（${counts.done}/${counts.total}）` : '子任务'}
        </Text>
        <Button
          size="xs"
          variant="ghost"
          icon="add"
          disabled={closed}
          tooltip={closed ? '任务已完成或已取消，请先改回进行中' : '添加子任务'}
          onPress={() => openSubCreate(task.id)}
        >
          添加
        </Button>
      </Row>
      {task.status === 'done' && counts.open > 0 ? (
        <Text size="xs" tone="warning">
          {`还有 ${counts.open} 个子任务未完成`}
        </Text>
      ) : null}
      {subtasks.map((sub) => (
        <Row key={sub.id} gap="xs" align="center">
          <Box grow minWidth={0}>
            <List label={`子任务 ${sub.key}`}>
              <ListItem
                title={`${STATUS_DOT[sub.status]} ${sub.key} ${sub.title}`}
                description={ownerText(task, sub)}
                onPress={() => openDetail(task.id, sub.id)}
              />
            </List>
          </Box>
          <Text size="sm" muted>
            ›
          </Text>
        </Row>
      ))}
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
