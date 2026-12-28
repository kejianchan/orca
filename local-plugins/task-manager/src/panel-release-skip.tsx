// 需要发版的任务没经过「待发布」就改成已完成：先在卡片里就地确认。
import { Box, Button, Callout, Text, atom, read, set } from 'orca'
import { isFinished } from './domain/registration-change'
import type { Task, TaskStatus } from './domain/task-model'
import { changeStatus } from './panel-state'

export const SKIP_QUESTION = '这个任务需要发版，还没登记发版。仍要改为已完成吗？'

/** records 是问的时候的操作记录条数：状态被别处改过（哪怕又改回来）确认就作废。 */
const releaseSkipAtom = atom<{ id: string; records: number } | null>('releaseSkip', null)

export function needsSkipConfirm(
  task: Task,
  next: TaskStatus,
  needsRelease = task.needsRelease
): boolean {
  return next === 'done' && needsRelease === true && !isFinished(task.status)
}

export function askReleaseSkip(task: Task): void {
  set(releaseSkipAtom, { id: task.id, records: task.activity.length })
}

export function dropReleaseSkip(id: string): void {
  if (read(releaseSkipAtom)?.id === id) {
    set(releaseSkipAtom, null)
  }
}

export function ReleaseSkipConfirm({ task }: { task: Task }) {
  const arm = read(releaseSkipAtom)
  if (
    arm?.id !== task.id ||
    arm.records !== task.activity.length ||
    !needsSkipConfirm(task, 'done')
  ) {
    return null
  }
  return (
    <Callout tone="warning">
      <Box gap="xs">
        <Text size="xs">{SKIP_QUESTION}</Text>
        <Box direction="row" gap="xs" wrap>
          <Button
            size="xs"
            variant="outline"
            onPress={() => {
              set(releaseSkipAtom, null)
              void changeStatus(task.id, 'done')
            }}
          >
            仍然改为已完成
          </Button>
          <Button size="xs" variant="ghost" onPress={() => set(releaseSkipAtom, null)}>
            取消
          </Button>
        </Box>
      </Box>
    </Callout>
  )
}
