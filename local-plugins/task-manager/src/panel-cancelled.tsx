// 「任务已取消，还有 N 个会话在跑」：每条一行，停止要就地确认。
import { Box, Button, Separator, Text, read, set, update } from 'orca'
import type { TaskStatus } from './domain/task-model'
import {
  cancelWatchAtom,
  cancelledAtom,
  confirmStop,
  dismissCancelled,
  keptOpenAtom,
  stopArmAtom,
  stopErrorAtom
} from './panel-cancelled-state'
import { openDispatch, openErrorAtom } from './panel-progress-state'
import type { CancelledSession } from './protocol'

const MINUTE = 60_000

function ran(startedAt: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(startedAt)) / MINUTE)
  if (minutes < 1) {
    return '已运行不到 1 分钟'
  }
  if (minutes < 60) {
    return `已运行 ${minutes} 分钟`
  }
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `已运行 ${hours} 小时` : `已运行 ${Math.floor(hours / 24)} 天`
}

function StopConfirm({ id, session }: { id: string; session: CancelledSession }) {
  const busy = read(stopArmAtom)?.busy === true
  const helpers = session.helpers > 0 ? `，它派出的 ${session.helpers} 个子会话也会一起停` : ''
  return (
    <Box gap="xs">
      <Text size="xs">{`停止后正在做的事会中断${helpers}`}</Text>
      <Box direction="row" gap="xs" wrap>
        <Button
          size="xs"
          variant="outline"
          tone="danger"
          disabled={busy}
          onPress={() => void confirmStop(id, session.dispatchId)}
        >
          确认停止
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onPress={() => set(stopArmAtom, null)}>
          取消
        </Button>
      </Box>
    </Box>
  )
}

function SessionRow({
  id,
  session,
  canStop,
  now
}: {
  id: string
  session: CancelledSession
  canStop: boolean
  now: number
}) {
  const { dispatchId } = session
  const arm = read(stopArmAtom)
  const armed = canStop && arm?.id === id && arm.dispatchId === dispatchId
  const title = session.title || dispatchId
  const errors = [read(stopErrorAtom)[dispatchId], read(openErrorAtom)[dispatchId]]
  return (
    <Box gap="xs">
      <Separator />
      <Box direction="row" gap="xs" wrap justify="between">
        <Box grow width={160}>
          <Text size="xs" weight="semibold">
            {title}
          </Text>
          <Text size="xs" muted>
            {[session.workspace, ran(session.startedAt, now)].filter(Boolean).join(' · ')}
          </Text>
        </Box>
        {armed ? null : (
          <Box direction="row" gap="xs">
            {canStop ? (
              <Button
                size="xs"
                variant="outline"
                disabled={arm?.busy === true}
                onPress={() => {
                  update(stopErrorAtom, (map) => ({ ...map, [dispatchId]: '' }))
                  set(stopArmAtom, { id, dispatchId, busy: false })
                }}
              >
                停止
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" onPress={() => void openDispatch(dispatchId, title)}>
              打开
            </Button>
          </Box>
        )}
      </Box>
      {session.alsoFor.map((other) => (
        <Text key={other.key} size="xs" tone="warning">
          {`也在做 ${other.key}「${other.title}」，停止会影响它`}
        </Text>
      ))}
      {armed ? <StopConfirm id={id} session={session} /> : null}
      {errors.map((error) =>
        error ? (
          <Text key={error} size="xs" tone="danger">
            {error}
          </Text>
        ) : null
      )}
    </Box>
  )
}

/** id 是任务或子任务 id；改回未取消时立刻不显示。 */
export function CancelledSessionList({
  id,
  status,
  sub
}: {
  id: string
  status: TaskStatus
  sub?: boolean
}) {
  const loaded = read(cancelledAtom)[id]
  const data =
    status === 'cancelled' && read(cancelWatchAtom)[id] && loaded?.sessions.length ? loaded : null
  const kept = read(keptOpenAtom)[id] ?? 0
  if (!data && kept === 0) {
    return null
  }
  return (
    <Box border radius="md" padding="sm" gap="xs" background="muted">
      {kept > 0 ? (
        <Text size="xs" tone="warning">
          {`有 ${kept} 个子会话设为保持打开，还在跑，请打开会话处理`}
        </Text>
      ) : null}
      {data ? (
        <>
          <Text size="xs" weight="semibold">
            {`${sub ? '子任务' : '任务'}已取消，还有 ${data.sessions.length} 个会话在跑`}
          </Text>
          {data.sessions.map((session) => (
            <SessionRow
              key={session.dispatchId}
              id={id}
              session={session}
              canStop={data.stop === 'ok'}
              now={data.at}
            />
          ))}
        </>
      ) : null}
      <Box direction="row">
        <Button size="xs" variant="ghost" onPress={() => dismissCancelled(id)}>
          {data ? '都不停，收起' : '收起'}
        </Button>
      </Box>
    </Box>
  )
}
