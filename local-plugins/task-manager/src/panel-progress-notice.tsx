// 进度读取失败 / 不完整的就地提示：保留上次结果。
import { Text, read } from 'orca'
import { formatClock } from './panel-format'
import { progressAtom } from './panel-progress-state'

export function ProgressNotice({ taskId }: { taskId: string }) {
  const entry = read(progressAtom)[taskId]
  if (!entry || (!entry.failed && !entry.data?.error)) {
    return null
  }
  const at = entry.data ? `（上次 ${formatClock(entry.data.fetchedAt)}）` : ''
  return (
    <Text size="xs" tone="warning">
      {entry.failed ? `暂时取不到最新进度${at}` : `部分进度暂时取不到${at}`}
    </Text>
  )
}
