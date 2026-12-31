// 方案确认的规则：命令、后台、面板共用同一份。面板也会载入它，所以不能依赖 node。随 task.mjs 一起复制。

export const GATED_STAGES = ['dev', 'test', 'review']
const STAGE_LABELS = { dev: '开发', test: '测试', review: '审查' }
const STATUS_LABELS = { review: '待验收', release: '待发布', done: '已完成' }
const REJECT_REASON_SHOWN = 200
// withdrawn = 待确认时移除到不够条件：算未提交，但要留着上次打回供比较。
const REVIEW_STATES = ['submitted', 'approved', 'rejected', 'withdrawn']
const NOTICE_STATES = ['sending', 'sent', 'failed', 'unsure', 'none']

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const strings = (v, names, optional = []) =>
  isObject(v) &&
  names.every((name) => typeof v[name] === 'string') &&
  optional.every((name) => v[name] === undefined || typeof v[name] === 'string')

const isRejected = (v) =>
  strings(v, ['at', 'bot', 'reason'], ['detour']) &&
  Array.isArray(v.files) &&
  v.files.every((f) => strings(f, ['id', 'name', 'hash']))

const isApproved = (v) =>
  strings(v, ['at']) &&
  strings(v.notice, ['state', 'at'], ['bot', 'reason', 'detour']) &&
  NOTICE_STATES.includes(v.notice.state)

/** 子任务的确认记录；没有或内容不对返回 null（只当未提交，不算数据损坏）。 */
export function reviewOf(sub) {
  const review = sub.planReview
  const valid =
    isObject(review) &&
    REVIEW_STATES.includes(review.state) &&
    strings(review.submitted, ['at', 'by', 'note'], ['noPrototype']) &&
    (review.rejected === undefined || isRejected(review.rejected)) &&
    (review.state !== 'rejected' || review.rejected !== undefined) &&
    (review.state !== 'approved' || isApproved(review.approved))
  return valid ? review : null
}

/** 启用时间文件的内容；读不出来返回 null。 */
export function sinceOf(value) {
  return isObject(value) &&
    value.schemaVersion === 1 &&
    typeof value.since === 'string' &&
    !Number.isNaN(Date.parse(value.since))
    ? value.since
    : null
}

const before = (at, since) => Date.parse(at) < Date.parse(since)

/** 按操作记录倒推启用那一刻的值：启用后第一次改它之前的值，没改过就是现在的。 */
const valueAt = (later, action, current) => {
  const change = later.find((e) => e.action === action && e.from !== e.to)
  return change ? change.from : current
}

export function isLegacy(sub, since) {
  if (!since || !before(sub.createdAt, since)) {
    return false
  }
  // 本功能自己写的记录带 review，不算改阶段，也不算汇报。
  const later = sub.activity.filter((e) => !e.review && !before(e.at, since))
  if (later.some((e) => e.action === 'progress' && e.to === 'plan')) {
    return false
  }
  return (
    GATED_STAGES.includes(valueAt(later, 'progress', sub.stage)) ||
    ['review', 'done'].includes(valueAt(later, 'status', sub.status))
  )
}

export const canDevelop = (sub, since) =>
  reviewOf(sub)?.state === 'approved' || isLegacy(sub, since)

export const isClosedStatus = (status) => status === 'done' || status === 'cancelled'

export const isWebPage = (path) => /\.html?$/i.test(path)
export const isPrototype = (item) => item.kind === 'image' || isWebPage(item.path)

/** 登记的内容够不够提交；够返回 null，否则返回原因。 */
export function submitShortfall(items, noPrototype) {
  if (!items.some((item) => !isPrototype(item))) {
    return '还没有登记文字方案，请先登记 spec 全文'
  }
  const prototypes = items.some(isPrototype)
  if (!prototypes && noPrototype === undefined) {
    return '还没有登记原型；没有界面改动的，用 --no-prototype 写明原因'
  }
  return prototypes && noPrototype !== undefined ? '已经登记了原型，不要再写 --no-prototype' : null
}

/** 意见写成一行放进拒绝提示。 */
const oneLine = (text) =>
  [...text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\p{Cf}/gu, '')]
    .slice(0, REJECT_REASON_SHOWN)
    .join('')

function subReason(sub) {
  const review = reviewOf(sub)
  if (review?.state === 'submitted') {
    return '方案还在等主人确认。请等主人在任务面板的「方案」页点「确认方案」；主人在聊天里对摘要说「同意」不算'
  }
  if (review?.state === 'rejected') {
    return `方案被主人打回了。请按意见修改，重新登记并提交确认。意见：${oneLine(review.rejected.reason)}`
  }
  return sub.plan
    ? `方案还没有提交确认。请执行 plan ${sub.key} --submit，主人在任务面板点「确认方案」后才能继续`
    : '还没有登记方案。请先登记完整方案（spec 全文和原型）并提交确认，主人在任务面板点「确认方案」后才能继续'
}

/** 子任务改到 stage 被拦时的提示；放行返回 null。 */
export function stageRefusal(sub, since, stage) {
  return !GATED_STAGES.includes(stage) || canDevelop(sub, since)
    ? null
    : `${sub.key} 不能进入「${STAGE_LABELS[stage]}」：${subReason(sub)}`
}

/** 父任务为什么还不能交付；能返回 null。 */
function parentReason(task, since, status) {
  const subs = task.subtasks ?? []
  const live = subs.filter((sub) => sub.status !== 'cancelled')
  if (live.length === 0) {
    const exempt = subs.length === 0 && since && before(task.createdAt, since)
    return exempt ? null : '还没有子任务。请先用 add 登记子任务，给每个子任务登记方案并经主人确认'
  }
  const pending = live.filter((sub) => !isClosedStatus(sub.status) && !canDevelop(sub, since))
  return status === 'review' && pending.length > 0
    ? `这些子任务的方案还没经主人确认：${pending.map((sub) => sub.key).join('、')}`
    : null
}

/** 命令改状态时的检查；item 是任务本身或它的子任务。 */
export function statusRefusal(task, item, since, status) {
  if (!Object.hasOwn(STATUS_LABELS, status)) {
    return null
  }
  let reason = null
  if (item === task) {
    reason = parentReason(task, since, status)
  } else if (status !== 'release' && !canDevelop(item, since)) {
    reason = subReason(item)
  }
  return reason && `${item.key} 不能改为「${STATUS_LABELS[status]}」：${reason}`
}

/** 登记方案后多输出的一行；不需要确认或已关闭返回 null。 */
export function reviewHint(sub, since) {
  if (canDevelop(sub, since) || isClosedStatus(sub.status)) {
    return null
  }
  const state = reviewOf(sub)?.state
  if (state === 'submitted') {
    return '方案确认：待确认，等主人确认。确认前不要开发'
  }
  return state === 'rejected'
    ? `方案确认：已打回。改完请执行 plan ${sub.key} --submit 重新提交`
    : `方案确认：还没有提交。登记齐了请执行 plan ${sub.key} --submit`
}

/** show 里的一行。 */
export function reviewLabel(sub, since) {
  const review = reviewOf(sub)
  if (review?.state === 'approved') {
    return '已确认'
  }
  if (isLegacy(sub, since)) {
    return '老任务，不需要确认'
  }
  if (review?.state === 'rejected') {
    return `已打回（意见：${oneLine(review.rejected.reason)}）`
  }
  return review?.state === 'submitted' ? '待确认' : '未提交'
}

/** 冒充检查：去掉空白和看不见的字符、全角与兼容写法归一后再比。 */
export const isOwnerName = (name) =>
  name.normalize('NFKC').replace(/[\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu, '') ===
  '主人'
