// 指派相关子组件：操作行里的指派下拉（待发 / 派给 / ×）、就地错误、展开详情里的指派信息、历史与操作记录。
import { Box, Button, IconButton, Row, Select, Stack, Text, read } from 'orca'
import {
  STATUS_LABELS,
  isTaskStatus,
  type ActivityEntry,
  type SubTask,
  type Task
} from './domain/task-model'
import {
  assignPickAtom,
  assignErrorAtom,
  assigningAtom,
  botsAtom,
  loadBots,
  cancelPick,
  pickBot,
  sendAssign
} from './panel-assign-state'
import { formatDateTime } from './panel-state'

const statusName = (value: string | null): string =>
  value === null ? '无' : isTaskStatus(value) ? STATUS_LABELS[value] : value

/**
 * 下拉宽度预算（侧栏 360px 为参照，见 SPEC 第 9 节）：
 * 面板容器 p-3（左右各 12 = 24）+ 预留滚动条槽（scrollbar-gutter: stable，最多 12）= 36，面板内容区 ≈ 324；
 * 卡片边框 2 + paddingX sm 左右各 8 = 18，卡片内可用 ≈ 306，再留约 8 的余量，按 298 算。
 * 一行 = 状态下拉 STATUS_WIDTH + 推进 24 + 间距 4 + 间距 4 + Bot 下拉；Bot 下拉封顶 BOT_MAX，保证 116+24+4+4+150 = 298。
 * Select 触发器固定 h-8 text-sm px-3，值单行省略：宽度 = 内边距 24 + 边框 2 + 文字与箭头间距 8 + 箭头 16（CHROME 50）+ 文字宽 + 余量 SLACK。
 */
export const STATUS_WIDTH = 116
const BOT_MIN = 84
const BOT_MAX = 150
const CHROME = 50
const SLACK = 8
const botWidth = (label: string): number => {
  const text = [...label].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 14 : 7.6), 0)
  return Math.min(BOT_MAX, Math.max(BOT_MIN, Math.ceil(text + CHROME + SLACK)))
}

/** 「需更新 Orca」占位用的固定宽度（文字约 76 + 触发器内边距等 50），加旁边 24 的图标，一行仍放得下。 */
const OUTDATED_WIDTH = 128
/** 旧版 Orca 的错误码：任务说明里是 orca_outdated，worker 当前实现是 orca_update_required，两个都认。 */
const isOutdatedCode = (code: string | undefined): boolean =>
  code === 'orca_outdated' || code === 'orca_update_required'
const RESEND = '__resend__'
const retryTip = (message: string): string => `重新获取 Bot 列表（${message}）`

/**
 * 指派控件（占操作行右侧一格）：下拉常驻，已指派时直接显示当前 Bot；选中后进入待发，
 * 旁边出现「派给」与 ×，这时调用方让状态下拉和推进按钮让位（见 isPicking）。
 * 已指派任务的下拉里多一项「重新发送给 X」。Bot 列表取不到 / 为空时下拉禁用并写明原因，旁边给重试按钮。
 * 传 sub 时指派的是子任务；没单独指派时占位显示「跟随 X」。
 */
export function AssignControl({ task, sub }: { task: Task; sub?: SubTask }) {
  const { id, key, assignee } = sub ?? task
  const taskId = sub ? task.id : undefined
  const follow = sub && !assignee && task.assignee ? `跟随 ${task.assignee}` : '指派'
  const botsState = read(botsAtom)
  const pick = read(assignPickAtom)
  const sending = read(assigningAtom) === id
  const picked = pick?.id === id ? pick.bot : null
  const bots = botsState.status === 'ok' ? botsState.bots : []
  let hint = ''
  let retry = ''
  let outdated = ''
  if (botsState.status === 'idle' || botsState.status === 'loading') {
    hint = '获取中…'
  } else if (botsState.status === 'error' && isOutdatedCode(botsState.code)) {
    // 旧版 Orca 没有发消息的宿主方法：下拉置灰，不给重试，完整说明放在旁边小图标的悬停提示里
    hint = '需更新 Orca'
    outdated = botsState.message
  } else if (botsState.status === 'error') {
    hint = '获取失败'
    retry = retryTip(botsState.message)
  } else if (bots.length === 0) {
    hint = '暂无 Bot'
    retry = retryTip('Orca 里还没有 Bot，创建后点此刷新')
  }
  const current = picked ?? assignee ?? ''
  const options = bots.map((bot) => ({
    value: bot.name,
    label: bot.paused ? `${bot.name}（已暂停）` : bot.name
  }))
  if (assignee && !bots.some((bot) => bot.name === assignee)) {
    options.unshift({ value: assignee, label: assignee })
  }
  if (assignee) {
    options.push({ value: RESEND, label: `重新发送给 ${assignee}` })
  }
  const shownName = options.find((o) => o.value === current)?.label ?? (current || hint || follow)
  return (
    <Row gap="xs" align="center">
      <Box width={outdated && !current ? OUTDATED_WIDTH : botWidth(shownName)}>
        <Select
          label={`${assignee ? '重新指派' : '指派'} ${key}`}
          labelHidden
          value={current}
          placeholder={hint || follow}
          disabled={hint !== '' || sending}
          options={options}
          onChange={(value) => {
            if (value === RESEND) {
              if (assignee) {
                pickBot(id, assignee, taskId)
              }
            } else {
              pickBot(id, value, taskId)
            }
          }}
        />
      </Box>
      {outdated ? (
        <IconButton
          icon="info"
          label={`版本提示 ${key}`}
          tooltip={outdated}
          variant="ghost"
          size="xs"
        />
      ) : null}
      {retry ? (
        <IconButton
          icon="refresh"
          label={`重试获取 Bot ${key}`}
          tooltip={retry}
          variant="ghost"
          size="xs"
          onPress={() => void loadBots()}
        />
      ) : null}
      {picked ? (
        <Row gap="xs" align="center">
          <Button
            size="xs"
            variant="solid"
            tone="accent"
            tooltip={`派给 ${picked}`}
            disabled={sending}
            onPress={() => void sendAssign(id)}
          >
            {sending ? '发送中…' : '派给'}
          </Button>
          <IconButton
            icon="close"
            label={`取消指派 ${key}`}
            tooltip="取消"
            variant="ghost"
            size="xs"
            disabled={sending}
            onPress={() => cancelPick(id)}
          />
        </Row>
      ) : null}
    </Row>
  )
}

/** 这个任务 / 子任务是否处于「待发 / 发送中」：状态下拉和推进按钮让位，操作行只放指派控件。 */
export function isPicking(id: string): boolean {
  return read(assignPickAtom)?.id === id || read(assigningAtom) === id
}

/** 已经有 Bot 在做时改派，提醒原会话还在跑。 */
export function ReassignHint({ task, sub }: { task: Task; sub?: SubTask }) {
  const working = sub ? (sub.assignee ?? task.assignee) : task.assignee
  return working && read(assignPickAtom)?.id === (sub ?? task).id ? (
    <Text size="xs" muted>
      原 Bot 的会话不会自动停止
    </Text>
  ) : null
}

/** 指派失败：就地一行中文错误，不改数据。 */
export function AssignError({ id }: { id: string }) {
  const error = read(assignErrorAtom)[id]
  return error ? (
    <Text size="xs" tone="danger">
      {`指派失败：${error}`}
    </Text>
  ) : null
}

function activityText(entry: ActivityEntry): string {
  const change =
    entry.action === 'assign'
      ? `指派 ${entry.from ?? '无'} → ${entry.to}`
      : `状态 ${statusName(entry.from)} → ${statusName(entry.to)}`
  return `${formatDateTime(entry.at)} · ${entry.by} · ${change}${entry.note ? `（${entry.note}）` : ''}`
}

/** 展开详情：指派历史 + 操作记录（无则不显示）。 */
export function AssignDetails({ task }: { task: Task }) {
  const last = task.assignHistory.at(-1)
  return (
    <Stack gap="xs">
      {task.assignee ? (
        <Text size="xs" muted>
          {`已指派 ${task.assignee}${last ? ` · ${formatDateTime(last.at)}` : ''}`}
        </Text>
      ) : null}
      {task.assignHistory.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            {`指派历史（${task.assignHistory.length}）`}
          </Text>
          {task.assignHistory.map((rec) => (
            <Text key={`${rec.at}|${rec.bot}`} size="xs" muted>
              {`${formatDateTime(rec.at)} · ${rec.bot}`}
            </Text>
          ))}
        </Stack>
      ) : null}
      {task.activity.length > 0 ? (
        <Stack gap="xs">
          <Text size="xs" weight="semibold">
            操作记录
          </Text>
          {task.activity.map((entry) => (
            <Text key={`${entry.at}|${entry.by}|${entry.action}|${entry.to}`} size="xs" muted>
              {activityText(entry)}
            </Text>
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}
