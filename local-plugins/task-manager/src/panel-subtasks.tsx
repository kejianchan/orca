// 卡片「子任务」页：清单与添加入口。
import { Box, Button, List, ListItem, Stack, Text } from 'orca'
import { subtaskAddRefusal } from './domain/subtask-rules'
import { STAGE_LABELS, STATUS_LABELS, type SubTask, type Task } from './domain/task-model'
import { isReleased } from './domain/task-release'
import { Pill, STATUS_TONE } from './panel-card-lines'
import { STATUS_DOT, subtaskCounts } from './panel-format'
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

export function SubtaskSection({ task }: { task: Task }) {
  const subtasks = task.subtasks ?? []
  const counts = subtaskCounts(task)
  const released = isReleased(task)
  // 灰掉的按钮不显示悬停提示，原因要直接写在卡片上。
  const refusal = released ? null : subtaskAddRefusal(task)
  const reopens = task.status === 'done' || task.status === 'release'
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
    </Stack>
  )
}
