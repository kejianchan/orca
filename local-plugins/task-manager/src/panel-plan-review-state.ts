// 方案确认：确认框、打回意见框和三个请求。按子任务分开记，切页和刷新都不丢（不持久化）。
import { atom, plugin, read, set, update } from 'orca'
import { REJECT_REASON_MAX } from './domain/plan-review'
import type { PlanNotice, SubTask, Task } from './domain/task-model'
import { codeOf } from './panel-acceptance-reads'
import { changedSinceSeen, readyPlanList, reloadPlan } from './panel-plan-state'
import { detailTabAtom, errorText, openDetail, refresh, tasksAtom } from './panel-state'

/** 后台最晚 27 秒给打回结论；面板等得更久，免得先报超时而后台其实已发出。 */
const REJECT_TIMEOUT_MS = 45_000

/** version 是展开确认框、意见框时看到的那一版。 */
export type ReviewForm = {
  mode: '' | 'confirm' | 'reject'
  version: string
  draft: string
  busy: boolean
  error: string
}

const BLANK: ReviewForm = { mode: '', version: '', draft: '', busy: false, error: '' }

export const reviewFormsAtom = atom<Record<string, ReviewForm>>('planReviewForms', {})

export const reviewFormOf = (subId: string): ReviewForm => read(reviewFormsAtom)[subId] ?? BLANK

export const patchReviewForm = (subId: string, patch: Partial<ReviewForm>): void =>
  update(reviewFormsAtom, (map) => ({ ...map, [subId]: { ...(map[subId] ?? BLANK), ...patch } }))

export const PLAN_CHANGED = '方案刚有改动，请刷新后再看'

export function openReviewForm(sub: SubTask, mode: 'confirm' | 'reject'): void {
  const list = readyPlanList(sub)
  if (!list) {
    return
  }
  const form = reviewFormOf(sub.id)
  // 确认框展开后变的，栏里已经写过提示了。
  const told = form.mode === 'confirm' && form.version !== list.version
  if (mode === 'confirm' && changedSinceSeen(sub) && !told) {
    // 页面上已经是新内容：让主人看过再点一次。
    patchReviewForm(sub.id, { mode: '', error: PLAN_CHANGED })
    return
  }
  patchReviewForm(sub.id, { mode, version: list.version, error: '' })
}

export const closeReviewForm = (subId: string): void =>
  patchReviewForm(subId, { mode: '', error: '' })

/** 列表顶部的提示：直接进「方案」页并读内容。 */
export function openPlanPage(taskId: string, subId: string): void {
  openDetail(taskId, subId)
  set(detailTabAtom, 'plan')
  void reloadPlan()
}

/** 这几种失败说明面板上的数据旧了。 */
const OUTDATED = new Set(['stale', 'closed', 'not_submitted', 'not_found'])

async function act(sub: SubTask, request: () => Promise<Task>): Promise<void> {
  if (reviewFormOf(sub.id).busy) {
    return
  }
  patchReviewForm(sub.id, { busy: true, error: '' })
  try {
    const task = await request()
    update(tasksAtom, (tasks) => tasks.map((item) => (item.id === task.id ? task : item)))
    update(reviewFormsAtom, ({ [sub.id]: _done, ...rest }) => rest)
    await refresh()
  } catch (error) {
    const code = codeOf(error)
    if (code && OUTDATED.has(code)) {
      await refresh()
      await reloadPlan()
    }
    const latest = read(tasksAtom)
      .flatMap((task) => task.subtasks ?? [])
      .find((item) => item.id === sub.id)
    const version = latest && readyPlanList(latest)?.version
    // 这次提示过了，下次点「确认方案」不再提示一遍。
    if (code === 'stale' && latest) {
      changedSinceSeen(latest)
    }
    const { mode } = reviewFormOf(sub.id)
    patchReviewForm(sub.id, {
      busy: false,
      error: errorText(error),
      // 确认框要重新展开再看一遍；意见框换成刷新后的版本，看过可以直接再发。
      mode: mode === 'confirm' ? '' : mode,
      ...(code === 'stale' && version ? { version } : {})
    })
  }
}

export function approvePlan(taskId: string, sub: SubTask): Promise<void> {
  const { version } = reviewFormOf(sub.id)
  return act(sub, () => plugin.request('subtasks.approvePlan', { taskId, subId: sub.id, version }))
}

export async function rejectPlan(taskId: string, sub: SubTask): Promise<void> {
  const { version, draft } = reviewFormOf(sub.id)
  if (draft.trim() === '') {
    patchReviewForm(sub.id, { error: '请先写意见' })
    return
  }
  if (draft.length > REJECT_REASON_MAX) {
    return
  }
  await act(sub, () =>
    plugin.request(
      'subtasks.rejectPlan',
      { taskId, subId: sub.id, version, reason: draft },
      { timeoutMs: REJECT_TIMEOUT_MS }
    )
  )
}

export function notifyPlan(taskId: string, sub: SubTask): Promise<void> {
  return act(sub, () => plugin.request('subtasks.notifyPlan', { taskId, subId: sub.id }))
}

/** 确认通知的结果；确认栏和记录页共用。 */
export function noticeLine({ state, bot, reason }: PlanNotice): string {
  switch (state) {
    case 'sending':
      return `正在通知 ${bot}…`
    case 'sent':
      return `已通知 ${bot}`
    case 'failed':
      return `没通知到 ${bot}：${reason}`
    case 'unsure':
      return '不确定有没有通知到，请先看 Bot 的会话'
    case 'none':
      return '还没有负责人，没有通知'
  }
}
