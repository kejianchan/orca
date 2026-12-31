// 子任务「方案」「原型」页：按当前登记读清单；方案页展开了哪项才读哪项，原型页逐张读全部图片。
import { atom, plugin, read, set, update, type PanelContext, type ReadonlyAtom } from 'orca'
import { isPrototype, reviewOf } from './domain/plan-review'
import { findSubtask } from './domain/subtask-rules'
import type { SubTask } from './domain/task-model'
import { codeOf } from './panel-acceptance-reads'
import {
  detailAtom,
  detailTabAtom,
  draftAtom,
  errorText,
  refresh,
  seenPlanAtom,
  tasksAtom
} from './panel-state'
import type { SubPlan, SubPlanFileContent, SubPlanList } from './protocol'

const TICK_MS = 1000

type PlanFileItem = SubPlanList['files'][number]
/** list 为 null 且没有 error = 读取中；登记刚换时先留着上一份清单。registered 见 listKey。 */
export type PlanEntry = { registered: string; list: SubPlanList | null; error: string }
/** version 不等于该项当前登记时一律当没有。 */
export type PlanFileEntry = {
  version: string
  content: SubPlanFileContent | null
  error: string
  /** 长文点「继续显示」接上的后几段。 */
  rest?: string[]
  moreError?: string
  /** content 还是换登记之前的旧图。 */
  old?: boolean
}

export const planAtom = atom<Record<string, PlanEntry>>('subPlans', {})
export const planFilesAtom = atom<Record<string, PlanFileEntry>>('subPlanFiles', {})
/** 主人手动展开或收起过的项。 */
export const planChoiceAtom = atom<Record<string, boolean>>('subPlanChoices', {})
/** 点「打开」的结果：message 是失败原因；archived = 打开的是登记的那份。 */
export const planOpenAtom = atom<
  Record<string, { version: string; message: string; archived?: boolean }>
>('subPlanOpens', {})
/** 有通知正在发时每秒走一下，让「正在通知」超时后能自己变成不确定。 */
export const planClockAtom = atom('subPlanClock', 0)

/** 按路径记：旧单份登记追加文件后编号会变，路径不变。 */
export const planFileKey = (subId: string, file: PlanFileItem): string => `${subId}|${file.path}`
export const planFileVersion = (file: PlanFileItem): string => JSON.stringify([file.id, file.at])

export function planKey(plan: SubPlan): string {
  const files = plan.files ?? [{ id: 'legacy', path: plan.path, at: plan.at }]
  return JSON.stringify([
    plan.at,
    plan.path,
    plan.by,
    files.map((file) => [file.id, file.path, file.at])
  ])
}

/** 清单里的版本号和变化标记还随提交、打回、确认而变。 */
function listKey(item: SubTask, plan: SubPlan): string {
  const review = reviewOf(item)
  return JSON.stringify([planKey(plan), review?.state, review?.submitted.at, review?.rejected?.at])
}

/** 与当前登记和确认状态对得上、读成功的清单；确认和打回只认它。 */
export function readyPlanList(item: SubTask): SubPlanList | null {
  const entry = read(planAtom)[item.id]
  return item.plan && entry && !entry.error && entry.registered === listKey(item, item.plan)
    ? entry.list
    : null
}

function seenNow(item: SubTask) {
  const list = readyPlanList(item)
  return (
    list && {
      subId: item.id,
      files: JSON.stringify(list.files.map((file) => [file.id, file.at])),
      submittedAt: reviewOf(item)?.submitted.at ?? ''
    }
  )
}

/** 记下进来后第一次看到的那版；停在页面上时第一次提交（文件没变）不算改动。 */
function noteSeen(subId: string): void {
  const detail = read(detailAtom)
  const task = detail?.subId === subId && read(tasksAtom).find((t) => t.id === detail.taskId)
  const item = task ? findSubtask(task, subId) : undefined
  const now = item && seenNow(item)
  const seen = read(seenPlanAtom)
  if (now && (seen?.subId !== subId || (!seen.submittedAt && seen.files === now.files))) {
    set(seenPlanAtom, now)
  }
}

/** 看过之后文件变了或重新提交过则返回 true，并把现在这版记为看过。 */
export function changedSinceSeen(item: SubTask): boolean {
  const now = seenNow(item)
  const seen = read(seenPlanAtom)
  if (!now || seen?.subId !== item.id) {
    return false
  }
  set(seenPlanAtom, now)
  return (
    seen.files !== now.files || (seen.submittedAt !== '' && seen.submittedAt !== now.submittedAt)
  )
}

/** 宿主画不了图时只给文字：原因以后台返回的为准。 */
export function planImageView(
  content: Extract<SubPlanFileContent, { kind: 'image' }>,
  canDraw: boolean
): { src: string } | { notice: string } {
  if ('reason' in content) {
    return { notice: content.reason }
  }
  return canDraw ? { src: content.src } : { notice: '当前 Orca 版本不能在面板里显示图片' }
}

/** 默认全部收起，主人展开过的才显示。 */
export function isPlanFileShown(
  subId: string,
  file: PlanFileItem,
  choices: Record<string, boolean>
): boolean {
  return choices[planFileKey(subId, file)] ?? false
}

let visibility: ReadonlyAtom<boolean> | null = null
const loading = new Set<string>()
/** 每个清单 / 每项最后一次请求的序号：更早发出的回来得再晚也不写入。 */
const latest = new Map<string, number>()

type Shown = {
  taskId: string
  subId: string
  registered: string
  planned: string
  tab: 'plan' | 'prototype'
}

/** 同一时间只读一张图：单张可达 8 MB，一个子任务最多 50 张。 */
let imageQueue: Promise<void> | null = null
/** 切回原型页或按清单「重试」后要重读的图。 */
const staleImages = new Set<string>()

/** 停在「方案」或「原型」页时，当前要显示的登记。 */
function shownPlan(): Shown | null {
  const detail = read(detailAtom)
  const tab = read(detailTabAtom)
  if (!detail || read(draftAtom) || (tab !== 'plan' && tab !== 'prototype')) {
    return null
  }
  const task = read(tasksAtom).find((t) => t.id === detail.taskId)
  const item = task && findSubtask(task, detail.subId)
  if (!item?.plan) {
    return null
  }
  return {
    ...detail,
    registered: listKey(item, item.plan),
    planned: planKey(item.plan),
    tab
  }
}

/** 同一请求在路上时不重发；返回的 isLatest 用来丢掉过时应答。 */
async function once(
  slot: string,
  request: string,
  run: (isLatest: () => boolean) => Promise<void>
): Promise<void> {
  if (loading.has(request)) {
    return
  }
  loading.add(request)
  const seq = (latest.get(slot) ?? 0) + 1
  latest.set(slot, seq)
  try {
    await run(() => latest.get(slot) === seq)
  } finally {
    loading.delete(request)
  }
}

function loadList({ taskId, subId, registered, planned }: Shown): Promise<void> {
  return once(subId, `${subId}|${registered}`, async (isLatest) => {
    const put = (list: SubPlanList | null, error: string, key = registered): void => {
      if (isLatest()) {
        update(planAtom, (map) => ({ ...map, [subId]: { registered: key, list, error } }))
      }
    }
    // 读到之前仍记着旧清单是哪一版的，免得旧清单被当成当前这版拿去确认。
    const before = read(planAtom)[subId]
    put(before?.list ?? null, '', before?.registered ?? '')
    try {
      const { plan } = await plugin.request('subtasks.plan', { taskId, subId })
      if (plan && planKey(plan) === planned) {
        put(plan, '')
        noteSeen(subId)
      } else {
        put(null, '方案刚刚更新过，请重试')
        void refresh()
      }
    } catch (error) {
      put(null, errorText(error))
    }
  })
}

export function loadPlanFile(taskId: string, subId: string, file: PlanFileItem): Promise<void> {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  return once(key, `${key}|${version}`, async (isLatest) => {
    const put = (content: SubPlanFileContent | null, error: string, stale = false): void => {
      if (isLatest()) {
        update(planFilesAtom, (map) => {
          const old = map[key]
          // 同一版重读：接上的后几段和它们的 hasMore 保留。
          const next =
            old?.version === version && old.rest && !error
              ? old
              : { version, content, error, old: stale }
          return { ...map, [key]: next }
        })
      }
    }
    // 同一份内容重读时旧的留着，不闪占位块；图片换了登记也先留着旧图。
    const before = read(planFilesAtom)[key]
    const keep = before?.version === version || before?.content?.kind === 'image'
    const stale = keep && (before?.version !== version || before.old)
    put(keep ? (before?.content ?? null) : null, '', stale)
    try {
      put(await plugin.request('subtasks.planFile', { taskId, subId, fileId: file.id }), '')
    } catch (error) {
      put(null, errorText(error))
      if (codeOf(error) === 'not_found') {
        void refresh()
      }
    }
  })
}

/** 长文接着读下一段，接在已显示的后面。 */
export function loadMorePlanFile(taskId: string, subId: string, file: PlanFileItem): Promise<void> {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const part = (read(planFilesAtom)[key]?.rest?.length ?? 0) + 1
  return once(`${key}|more`, `${key}|${version}|${part}`, async () => {
    const patch = (change: (entry: PlanFileEntry) => PlanFileEntry): void =>
      update(planFilesAtom, (map) => {
        const entry = map[key]
        return entry?.version === version && (entry.rest?.length ?? 0) === part - 1
          ? { ...map, [key]: change(entry) }
          : map
      })
    patch((entry) => ({ ...entry, moreError: '' }))
    try {
      const next = await plugin.request('subtasks.planFile', {
        taskId,
        subId,
        fileId: file.id,
        part
      })
      if (next.kind === 'text') {
        patch((entry) => ({
          ...entry,
          content:
            entry.content?.kind === 'text'
              ? { ...entry.content, hasMore: next.hasMore }
              : entry.content,
          rest: [...(entry.rest ?? []), next.content]
        }))
      }
    } catch (error) {
      patch((entry) => ({ ...entry, moreError: errorText(error) }))
    }
  })
}

/** 清单与当前登记对得上才返回。 */
function shownFiles({ subId, planned }: Shown): PlanFileItem[] {
  const list = read(planAtom)[subId]?.list
  return list && planKey(list) === planned ? list.files : []
}

const isOutdated = (subId: string, file: PlanFileItem): boolean =>
  read(planFilesAtom)[planFileKey(subId, file)]?.version !== planFileVersion(file)

/** 原型页下一张要读的图；切走、隐藏或登记换了就自然停下。 */
function nextImage(): { shown: Shown; file: PlanFileItem } | null {
  const shown = visibility !== null && !read(visibility) ? null : shownPlan()
  if (shown?.tab !== 'prototype') {
    return null
  }
  const file = shownFiles(shown).find(
    (item) =>
      item.kind === 'image' &&
      (staleImages.has(planFileKey(shown.subId, item)) || isOutdated(shown.subId, item))
  )
  return file ? { shown, file } : null
}

async function drainImages(): Promise<void> {
  for (let next = nextImage(); next; next = nextImage()) {
    const { shown, file } = next
    staleImages.delete(planFileKey(shown.subId, file))
    await loadPlanFile(shown.taskId, shown.subId, file)
  }
}

function loadImages(): Promise<void> {
  if (!imageQueue) {
    const queue: Promise<void> = drainImages().finally(() => {
      if (imageQueue === queue) {
        imageQueue = null
      }
    })
    imageQueue = queue
  }
  return imageQueue
}

/** 读正在显示的项；force 时读过的也重读。 */
async function loadShownFiles(force: boolean): Promise<void> {
  const shown = shownPlan()
  if (!shown) {
    return
  }
  const { taskId, subId, tab } = shown
  if (tab === 'prototype') {
    if (force) {
      for (const file of shownFiles(shown)) {
        staleImages.add(planFileKey(subId, file))
      }
    }
    await loadImages()
    return
  }
  const choices = read(planChoiceAtom)
  const wanted = shownFiles(shown).filter(
    (file) =>
      !isPrototype(file) &&
      isPlanFileShown(subId, file, choices) &&
      // 已经接着显示过的长文不重读。
      ((force && !read(planFilesAtom)[planFileKey(subId, file)]?.rest) || isOutdated(subId, file))
  )
  await Promise.all(wanted.map((file) => loadPlanFile(taskId, subId, file)))
}

/** 切到该页、按清单的「重试」时读一次。 */
export async function reloadPlan(): Promise<void> {
  const shown = shownPlan()
  if (shown) {
    await loadList(shown)
    await loadShownFiles(true)
  }
}

/** 正在看的子任务还在「正在通知」时走一下表；不看有没有方案清单。 */
function tickClock(): void {
  const detail = read(detailAtom)
  const task = detail && read(tasksAtom).find((t) => t.id === detail.taskId)
  const item = task && findSubtask(task, detail.subId)
  if (item && reviewOf(item)?.approved?.notice.state === 'sending') {
    set(planClockAtom, Date.now())
  }
}

/** 停在该页时登记换了就读新的；读过（含失败）的不重读。 */
export async function planTick(): Promise<void> {
  if (visibility !== null && !read(visibility)) {
    return
  }
  tickClock()
  const shown = shownPlan()
  if (!shown) {
    return
  }
  if (read(planAtom)[shown.subId]?.registered !== shown.registered) {
    await loadList(shown)
  }
  await loadShownFiles(false)
}

export async function togglePlanFile(
  taskId: string,
  subId: string,
  file: PlanFileItem,
  show: boolean
): Promise<void> {
  const key = planFileKey(subId, file)
  update(planChoiceAtom, (map) => ({ ...map, [key]: show }))
  const entry = read(planFilesAtom)[key]
  if (show && (entry?.version !== planFileVersion(file) || entry.error)) {
    await loadPlanFile(taskId, subId, file)
  }
}

export async function openPlanFile(
  taskId: string,
  subId: string,
  file: PlanFileItem
): Promise<void> {
  const key = planFileKey(subId, file)
  const version = planFileVersion(file)
  const put = (message: string, archived = false): void =>
    update(planOpenAtom, (map) => ({ ...map, [key]: { version, message, archived } }))
  put('')
  try {
    const { opened } = await plugin.request('subtasks.openPlanFile', {
      taskId,
      subId,
      fileId: file.id
    })
    put('', opened === 'archive')
  } catch (error) {
    put(errorText(error))
  }
}

/** 每次面板运行一次。 */
export function startPlan(ctx: PanelContext): void {
  visibility = ctx.visible
  loading.clear()
  latest.clear()
  imageQueue = null
  staleImages.clear()
  const timer = setInterval(() => void planTick(), TICK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
  void refresh().then(() => planTick())
}
