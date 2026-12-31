// 「记录」页：合并后的操作记录（默认最近 3 条，子任务详情也用）；任务卡片另列全部指派历史。
import { Box, Button, Separator, Stack, Text, atom, read, update } from 'orca'
import type { AssignRecord, PlanReview, SubActivity, Task } from './domain/task-model'
import { formatDateTime } from './panel-format'
import { recordLines } from './panel-records'

const RECENT = 3
const openAtom = atom<Record<string, boolean>>('cardRecordsOpen', {})

/** 时间列按本卡片里最长的时间取宽（12px 字，数字约 7.4、其余约 5）。 */
function timeWidth(times: string[]): number {
  const width = (time: string): number =>
    [...time].reduce((sum, ch) => sum + (/\d/.test(ch) ? 7.4 : 5), 0)
  return Math.ceil(Math.max(0, ...times.map(width))) + 8
}

export function RecordLog({
  id,
  activity,
  approved
}: {
  id: string
  activity: Task['activity'] | SubActivity[]
  /** 子任务方案的确认记录：通知结果跟着确认那条显示。 */
  approved?: PlanReview['approved']
}) {
  const lines = recordLines(activity, approved)
  const open = read(openAtom)[id] === true
  const shown = open ? lines : lines.slice(0, RECENT)
  const width = timeWidth(shown.map((line) => line.time))
  return (
    <>
      {lines.length === 0 ? (
        <Text size="xs" muted>
          还没有操作记录
        </Text>
      ) : null}
      {shown.map((line) => (
        <Box key={line.key} direction="row" align="start" gap="sm">
          <Box width={width} shrink={false}>
            <Text size="xs" muted>
              {line.time}
            </Text>
          </Box>
          <Box grow minWidth={0}>
            <Text size="xs">{line.text}</Text>
          </Box>
        </Box>
      ))}
      {lines.length > RECENT ? (
        <Box direction="row">
          <Button
            size="xs"
            variant="ghost"
            onPress={() => update(openAtom, (map) => ({ ...map, [id]: !open }))}
          >
            {open ? '收起' : `展开其余 ${lines.length - RECENT} 条`}
          </Button>
        </Box>
      ) : null}
    </>
  )
}

export function CardRecords({ task }: { task: Task }) {
  // 最新在上。
  const history = task.assignHistory.reduceRight<AssignRecord[]>((list, rec) => [...list, rec], [])
  return (
    <Stack gap="sm">
      <Text size="xs" muted weight="semibold">
        操作记录
      </Text>
      <RecordLog id={task.id} activity={task.activity} />
      {history.length > 0 ? (
        <Stack gap="xs">
          <Separator />
          <Text size="xs" weight="semibold">
            {`指派历史（${history.length}）`}
          </Text>
          {history.map((rec) => (
            <Text key={`${rec.at}|${rec.bot}`} size="xs" muted>
              {`${formatDateTime(rec.at)} · ${rec.bot}`}
            </Text>
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}
