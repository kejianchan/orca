// 验收同步：验收设置页里的一节，以及任务列表顶部的提示。
import { Box, Button, Callout, Row, Separator, Skeleton, Stack, Text, read } from 'orca'
import type { SyncItem } from './protocol'
import { formatDateTime } from './panel-format'
import { openSettings } from './panel-settings-state'
import {
  backfill,
  loadSync,
  syncAtom,
  syncBusyAtom,
  syncOutcomeAtom,
  undo,
  type SyncKind
} from './panel-sync-state'

const VERBS: Record<SyncKind, string> = { backfill: '补记', undo: '撤销' }
const UNAVAILABLE_NOTES = {
  outdated: '当前 Orca 版本不支持记录验收，请把 Orca 更新到 1.4.322 或更高版本。',
  denied: '插件没有「记录 / 撤销验收」权限，请在 Orca 里重新安装本插件并批准这项权限。'
}

/** 任务列表顶部：只在能补记且有待补记时出现。 */
export function SyncNotice() {
  const status = read(syncAtom)
  if (status?.state !== 'ok' || status.pending.length === 0) {
    return null
  }
  return (
    <Callout tone="warning">
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Text size="xs">{`有 ${status.pending.length} 条以前的验收还没同步到编排`}</Text>
        </Box>
        <Button size="xs" variant="outline" onPress={openSettings}>
          查看
        </Button>
      </Row>
    </Callout>
  )
}

function Item({ item, kind }: { item: SyncItem; kind: SyncKind }) {
  const busy = read(syncBusyAtom)
  const failure = read(syncOutcomeAtom)?.failed.find((f) => f.dispatchId === item.dispatchId)
  const running = busy?.kind === kind && !busy.all && busy.ids.includes(item.dispatchId)
  const ended = item.endedAt ? `${formatDateTime(item.endedAt)} 结束` : '结束时间未知'
  return (
    <Box border radius="md" padding="sm" direction="column" gap="none">
      {item.subtasks.map((sub) => (
        <Text key={sub.key} size="xs" weight="semibold" truncate>
          {`${sub.key} ${sub.title}`}
        </Text>
      ))}
      <Text size="xs" muted truncate>
        {`派发：${item.title || item.dispatchId}`}
      </Text>
      <Row justify="between" align="end" gap="xs">
        <Box grow minWidth={0}>
          <Text size="xs" muted>
            {`${ended} · 完成方式：${item.doneBy}`}
          </Text>
        </Box>
        <Button
          size="xs"
          variant="outline"
          disabled={busy !== null}
          onPress={() => void (kind === 'backfill' ? backfill([item]) : undo([item]))}
        >
          {running ? `${VERBS[kind]}中…` : VERBS[kind]}
        </Button>
      </Row>
      {failure ? (
        <Text size="xs" tone="danger">
          {failure.reason}
        </Text>
      ) : null}
    </Box>
  )
}

function List({ items, kind }: { items: SyncItem[]; kind: SyncKind }) {
  const busy = read(syncBusyAtom)
  const running = busy?.kind === kind && busy.all
  return (
    <Stack gap="xs">
      <Text size="xs" weight="semibold">
        {`${kind === 'backfill' ? '待补记' : '已补记'}（${items.length}）`}
      </Text>
      {items.map((item) => (
        <Item key={item.dispatchId} item={item} kind={kind} />
      ))}
      <Row justify="end">
        <Button
          size="xs"
          variant={kind === 'backfill' ? 'solid' : 'outline'}
          disabled={busy !== null}
          onPress={() => void (kind === 'backfill' ? backfill(items, true) : undo(items, true))}
        >
          {running ? `${VERBS[kind]}中…` : `全部${VERBS[kind]}`}
        </Button>
      </Row>
    </Stack>
  )
}

/** 部分失败的条数；还在列表里的原因写在那一条下面。 */
function Outcome({ pending, backfilled }: { pending: SyncItem[]; backfilled: SyncItem[] }) {
  const listed = [...pending, ...backfilled]
  const outcome = read(syncOutcomeAtom)
  if (!outcome) {
    return null
  }
  if (outcome.error) {
    // 超时时后台可能还在写：只按列表里实际还剩的说，都处理完了就不提。
    const source = outcome.kind === 'backfill' ? pending : backfilled
    return source.some((item) => outcome.ids.includes(item.dispatchId)) ? (
      <Text size="xs" tone="warning">
        {`没有等到${VERBS[outcome.kind]}结果，列表按当前实际情况显示：${outcome.error}`}
      </Text>
    ) : null
  }
  const gone = outcome.failed.filter(
    (f) => !listed.some((item) => item.dispatchId === f.dispatchId)
  )
  return (
    <Stack gap="none">
      <Row gap="sm" wrap>
        <Text size="xs">{`成功 ${outcome.succeeded} 条`}</Text>
        <Text size="xs" tone="danger">
          {`失败 ${outcome.failed.length} 条`}
        </Text>
      </Row>
      {gone.map((failure) => (
        <Text key={failure.dispatchId} size="xs" tone="danger">
          {`${failure.name}：${failure.reason}`}
        </Text>
      ))}
    </Stack>
  )
}

function Body() {
  const status = read(syncAtom)
  if (!status) {
    return <Skeleton shape="block" lines={2} label="正在读取验收同步" />
  }
  if (status.state !== 'ok') {
    return (
      <Text size="xs" muted>
        {UNAVAILABLE_NOTES[status.state]}
      </Text>
    )
  }
  const { pending, backfilled, error } = status
  return (
    <Stack gap="xs">
      {error ? (
        <Row justify="between" align="center" gap="xs">
          <Box grow minWidth={0}>
            <Text size="xs" tone="danger">
              {error}
            </Text>
          </Box>
          <Button size="xs" variant="outline" icon="refresh" onPress={() => void loadSync()}>
            重试
          </Button>
        </Row>
      ) : null}
      <Outcome pending={pending} backfilled={backfilled} />
      {pending.length > 0 ? <List items={pending} kind="backfill" /> : null}
      {pending.length === 0 && !error ? (
        <Text size="xs" muted>
          没有需要补记的验收
        </Text>
      ) : null}
      {backfilled.length > 0 ? <List items={backfilled} kind="undo" /> : null}
    </Stack>
  )
}

export function SyncSection() {
  return (
    <Stack gap="xs">
      <Separator />
      <Text size="sm" weight="semibold">
        验收同步
      </Text>
      <Body />
    </Stack>
  )
}
