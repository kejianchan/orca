// 「方案」「原型」页顶部的确认栏：按状态显示；确认框和打回意见框在原处展开。
import { Box, Button, Callout, Stack, Text, Textarea, h, read } from 'orca'
import { planItems } from './domain/plan-files'
import {
  REJECT_REASON_MAX,
  isPrototype,
  isViolation,
  isWebPage,
  noticeStateOf,
  planStateOf,
  reviewOf
} from './domain/plan-review'
import {
  STAGE_LABELS,
  isClosed,
  type PlanReview,
  type SubTask,
  type Task
} from './domain/task-model'
import { formatDateTime, hideHome } from './panel-format'
import {
  approvePlan,
  closeReviewForm,
  PLAN_CHANGED,
  noticeLine,
  notifyPlan,
  openReviewForm,
  patchReviewForm,
  rejectPlan,
  reviewFormOf
} from './panel-plan-review-state'
import { planClockAtom, readyPlanList } from './panel-plan-state'
import { reviewSinceAtom } from './panel-state'
import type { SubPlanList } from './protocol'

/** 从共同的上级目录写起，同名文件分得清。 */
function shortNames(paths: string[]): string[] {
  const split = paths.map((path) => path.split(/[/\\]/))
  const dirs = split.filter((_, index) => paths[index] !== '').map((parts) => parts.slice(0, -1))
  let shared = 0
  while (
    dirs.length > 0 &&
    shared < dirs[0].length &&
    dirs.every((dir) => dir[shared] === dirs[0][shared])
  ) {
    shared += 1
  }
  return split.map((parts, index) => (paths[index] ? parts.slice(shared).join('/') : '文字说明'))
}

/** 「文字 2 份 · 原型 1 个网页、1 张图」。 */
function summary(sub: SubTask, noPrototype: string | undefined): string {
  const items = sub.plan ? planItems(sub.plan) : []
  const prototypes = items.filter(isPrototype)
  const pages = prototypes.filter((item) => isWebPage(item.path)).length
  const images = prototypes.length - pages
  const counts = [pages && `${pages} 个网页`, images && `${images} 张图`].filter(Boolean)
  const docs = `文字 ${items.length - prototypes.length} 份`
  if (counts.length > 0) {
    return `${docs} · 原型 ${counts.join('、')}`
  }
  return noPrototype ? `${docs} · 没有原型：${noPrototype}` : docs
}

/** 和上次打回时相比；没有可比的返回空串。 */
function comparison({ files, removed = [] }: SubPlanList): string {
  if (!files.some((file) => file.change)) {
    return ''
  }
  if (removed.length === 0 && files.every((file) => file.change === 'same')) {
    return '和上次打回时相比，内容没有变化'
  }
  const counts = (
    [
      ['new', '新增'],
      ['changed', '改过'],
      ['same', '没变']
    ] as const
  ).flatMap(([change, label]) => {
    const count = files.filter((file) => file.change === change).length
    return count > 0 ? [`${label} ${count}`] : []
  })
  const names = shortNames([...files.map((file) => file.path), ...removed]).slice(files.length)
  const gone = names.length > 0 ? `。已移除：${names.join('、')}` : ''
  return `和上次打回时相比：${counts.join(' · ')}${gone}`
}

const Muted = ({ children }: { children: string }) => (
  <Text size="xs" muted>
    {children}
  </Text>
)

const Danger = ({ children }: { children: string }) => (
  <Text size="xs" tone="danger">
    {hideHome(children)}
  </Text>
)

function ConfirmBox({ taskId, sub, list }: { taskId: string; sub: SubTask; list: SubPlanList }) {
  const { busy } = reviewFormOf(sub.id)
  // 文字在前，网页其次，图片最后：和两页里看到的顺序一致。
  const rank = (file: SubPlanList['files'][number]): number =>
    file.kind === 'image' ? 2 : isPrototype(file) ? 1 : 0
  const ordered = [...list.files].sort((a, b) => rank(a) - rank(b))
  return (
    <Callout tone="warning" title="确认这份方案？确认后 Bot 可以进开发">
      <Stack gap="xs">
        <Text size="xs">确认后一直有效，之后方案再改也不会重新找你确认。</Text>
        <Stack gap="none">
          {shortNames(ordered.map((file) => file.path)).map((name) => (
            <Text key={name} size="xs">
              {`• ${name}`}
            </Text>
          ))}
        </Stack>
        <Box direction="row" gap="xs" wrap>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onPress={() => void approvePlan(taskId, sub)}
          >
            确认，可以进开发
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onPress={() => closeReviewForm(sub.id)}>
            取消
          </Button>
        </Box>
      </Stack>
    </Callout>
  )
}

function RejectBox({ taskId, sub, bot }: { taskId: string; sub: SubTask; bot: string }) {
  const { draft, busy, error } = reviewFormOf(sub.id)
  const tooLong = draft.length > REJECT_REASON_MAX
  return (
    <Stack gap="xs">
      <Textarea
        label="打回意见（必填，原文发给 Bot）"
        placeholder="哪里不对、要改成什么样"
        rows={4}
        value={draft}
        // 发送期间不收新输入（成功后会清空）；不置灰，意见照样看得清。
        onChange={(value) => {
          if (!busy) {
            patchReviewForm(sub.id, { draft: value, error: '' })
          }
        }}
      />
      {tooLong ? (
        <Danger>{`意见最多 ${REJECT_REASON_MAX} 字，现在 ${draft.length} 字，请删减后再发`}</Danger>
      ) : null}
      {error ? <Danger>{error}</Danger> : null}
      <Box direction="row" gap="xs" wrap>
        <Button
          size="xs"
          variant="solid"
          disabled={busy || tooLong || !readyPlanList(sub)}
          onPress={() => void rejectPlan(taskId, sub)}
        >
          {`发给 ${bot}`}
        </Button>
        <Button size="xs" variant="ghost" disabled={busy} onPress={() => closeReviewForm(sub.id)}>
          取消
        </Button>
      </Box>
    </Stack>
  )
}

function Submitted({ task, sub, review }: { task: Task; sub: SubTask; review: PlanReview }) {
  const { mode, version, busy, error } = reviewFormOf(sub.id)
  const list = readyPlanList(sub)
  const bot = sub.assignee ?? task.assignee
  const { by, at, note, noPrototype } = review.submitted
  const compared = list ? comparison(list) : ''
  // 展开确认框后清单换了版本：收起，让主人重新看。
  const changed = mode === 'confirm' && list !== null && list.version !== version
  const rejecting = mode === 'reject' && bot !== null
  const message = changed ? PLAN_CHANGED : error
  return (
    <Box border radius="md" padding="sm" gap="sm" background="card">
      <Box direction="row" gap="xs" justify="between" wrap>
        <Text size="sm" weight="semibold">
          方案待你确认
        </Text>
        <Muted>{`${by} · ${formatDateTime(at)}`}</Muted>
      </Box>
      {note ? <Text size="xs">{note}</Text> : null}
      <Muted>{summary(sub, noPrototype)}</Muted>
      {compared ? <Muted>{compared}</Muted> : null}
      {rejecting ? (
        <RejectBox taskId={task.id} sub={sub} bot={bot} />
      ) : (
        <>
          {message ? <Danger>{message}</Danger> : null}
          {mode === 'confirm' && list && !changed ? (
            <ConfirmBox taskId={task.id} sub={sub} list={list} />
          ) : (
            <Box direction="row" gap="xs" wrap align="center">
              <Button
                size="xs"
                variant="solid"
                disabled={busy || !list}
                onPress={() => openReviewForm(sub, 'confirm')}
              >
                确认方案
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={busy || !list || !bot}
                onPress={() => openReviewForm(sub, 'reject')}
              >
                打回
              </Button>
              {bot ? null : (
                <Text size="xs" tone="warning">
                  还没有负责人，请先指派
                </Text>
              )}
            </Box>
          )}
        </>
      )}
    </Box>
  )
}

function Approved({
  taskId,
  sub,
  approved
}: {
  taskId: string
  sub: SubTask
  approved: NonNullable<PlanReview['approved']>
}) {
  const { busy, error } = reviewFormOf(sub.id)
  const state = noticeStateOf(approved.notice, read(planClockAtom))
  const line = noticeLine({ ...approved.notice, state })
  const text = state === 'none' ? `${line}。指派后也可以点「重新通知」` : line
  const retry = state === 'failed' || state === 'unsure' || state === 'none'
  return (
    <Box border radius="md" padding="sm" gap="sm" background="card">
      <Box direction="row" gap="xs" wrap>
        <Text size="xs" tone="success" weight="semibold">
          ✓ 方案已确认
        </Text>
        <Muted>{`· ${formatDateTime(approved.at)}`}</Muted>
      </Box>
      <Box direction="row" gap="xs" justify="between" wrap align="center">
        {state === 'failed' || state === 'unsure' ? <Danger>{text}</Danger> : <Muted>{text}</Muted>}
        {retry ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onPress={() => void notifyPlan(taskId, sub)}
          >
            重新通知
          </Button>
        ) : null}
      </Box>
      {error ? <Danger>{error}</Danger> : null}
    </Box>
  )
}

function ReviewState({ task, sub }: { task: Task; sub: SubTask }) {
  const state = planStateOf(sub, read(reviewSinceAtom))
  const review = reviewOf(sub)
  if (state === 'legacy') {
    return <Muted>老任务，不需要确认方案</Muted>
  }
  if (state === 'submitted' && review) {
    return <Submitted task={task} sub={sub} review={review} />
  }
  if (state === 'approved' && review?.approved) {
    return <Approved taskId={task.id} sub={sub} approved={review.approved} />
  }
  if (state === 'rejected' && review?.rejected) {
    const { at, bot, reason } = review.rejected
    return (
      <Box border radius="md" padding="sm" gap="sm" background="card">
        <Text size="sm" weight="semibold">
          已打回，等 Bot 修改后重新提交
        </Text>
        <Muted>{`${formatDateTime(at)} 发给 ${bot}`}</Muted>
        <Box background="muted" radius="md" padding="sm">
          {reason.split('\n').map((line, index) =>
            // 按行画：意见原文的换行要保留。
            h('Text', { key: String(index), size: 'xs' }, line)
          )}
        </Box>
      </Box>
    )
  }
  return <Muted>Bot 还没有提交确认</Muted>
}

export function PlanReviewBar({ task, sub }: { task: Task; sub: SubTask }) {
  if (isClosed(task.status) || isClosed(sub.status)) {
    return null
  }
  const since = read(reviewSinceAtom)
  return (
    <Stack gap="sm">
      {isViolation(sub, since) && sub.stage ? (
        <Callout tone="danger" title={`方案没经你确认，就进了「${STAGE_LABELS[sub.stage]}」`}>
          <Text size="xs">
            {planStateOf(sub, since) === 'submitted'
              ? '请到 Bot 的会话里问清楚。下面仍可以确认或打回。'
              : '请到 Bot 的会话里问清楚。'}
          </Text>
        </Callout>
      ) : null}
      <ReviewState task={task} sub={sub} />
    </Stack>
  )
}
