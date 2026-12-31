// 面板状态与动作：atom + 只经 plugin.request('tasks.*') 访问数据。
import { atom, plugin, read, set, update } from 'orca'
import {
  isClosed,
  type SubTask,
  type Task,
  type TaskPriority,
  type TaskStatus
} from './domain/task-model'
import {
  formatLocalDate,
  type AssigneeFilter,
  filterTasks,
  sortTasks,
  type PriorityFilter,
  type SortKey,
  type StatusFilter
} from './domain/task-rules'
import { discardUploads, formIdOf, newFormId, savingAtom, type DraftShot } from './panel-draft'
import { formatDateTime } from './panel-format'

/** 表单草稿；id 为 null 表示新建。error 是就地显示的校验 / 保存错误。 */
export type Draft = {
  id: string | null
  title: string
  source: string
  priority: TaskPriority
  status: TaskStatus
  planDate: string
  dueDate: string
  description: string
  /** 升级前保存的草稿没有这一项；缺少时保存不带它，任务保持原值。 */
  needsRelease?: boolean
  /** 改过截图才有值（保存后的完整清单）；没有则保存时不动已有截图。 */
  shots?: DraftShot[]
  /** 每次打开表单换一个，迟到的上传不会进别的表单。 */
  formId?: string
  error: string
  /** 有值表示这是子任务表单（只用标题和描述）；subId 为 null 表示添加。 */
  sub?: { taskId: string; subId: string | null }
}

export const DELETE_CONFIRM_MS = 3000

// 数据（来自 worker）
export const tasksAtom = atom<Task[]>('tasks', [])
export const loadedAtom = atom('loaded', false)
/** 方案确认的启用时间，判断老任务用；null = 读不到，按都要确认处理。 */
export const reviewSinceAtom = atom<string | null>('planReviewSince', null)
export const loadErrorAtom = atom('loadError', '')
export const actionErrorAtom = atom('actionError', '')

// 筛选与排序：记住（persist: plugin）。搜索词不记。
export const statusFilterAtom = atom<StatusFilter>('filter.status', 'open', { persist: 'plugin' })
export const priorityFilterAtom = atom<PriorityFilter>('filter.priority', 'all', {
  persist: 'plugin'
})
export const assigneeFilterAtom = atom<AssigneeFilter>('filter.assignee', 'all', {
  persist: 'plugin'
})
export const sortAtom = atom<SortKey>('sort', 'due', { persist: 'plugin' })
export const keywordAtom = atom('keyword', '')

// 视图状态：表单草稿（null = 列表）、展开、删除确认。
// 草稿与展开用 plugin 作用域保存，未保存的表单重开面板仍在；删除确认带时间戳，过期即失效。
export const draftAtom = atom<Draft | null>('draft', null, { persist: 'plugin' })
export const expandedAtom = atom<Record<string, boolean>>('expanded', {}, { persist: 'plugin' })
export const deleteArmAtom = atom<{ id: string; at: number } | null>('deleteArm', null, {
  persist: 'plugin'
})

/** 子任务页是否展开已结束的那部分，按任务分别记住。 */
export const closedShownAtom = atom<Record<string, boolean>>(
  'subtasks.closedShown',
  {},
  { persist: 'plugin' }
)
export type SubtaskFilter = 'all' | 'open' | 'closed'
/** 子任务页的状态筛选，按任务分别记；不持久化，重开面板回到全部。 */
export const subtaskFilterAtom = atom<Record<string, SubtaskFilter>>('subtasks.filter', {})

/** 打开中的子任务详情；null = 列表。 */
export const detailAtom = atom<{ taskId: string; subId: string } | null>('detail', null, {
  persist: 'plugin'
})
export const detailTabAtom = atom('detailTab', 'progress')
/** 每张卡片各记各的标签页；不持久化，重开面板回到子任务。 */
export const cardTabAtom = atom<Record<string, string>>('cardTab', {})

export function blankDraft(): Draft {
  return {
    id: null,
    title: '',
    source: '',
    priority: 'medium',
    status: 'todo',
    planDate: '',
    dueDate: '',
    description: '',
    needsRelease: false,
    error: ''
  }
}

export function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '操作失败，请重试'
}

let refreshing: Promise<void> | null = null
let refreshAgain = false

/** 拉取任务列表。并发的刷新合并成「当前一次 + 结束后补一次」；数据没变就不替换 atom，避免列表无谓重算。 */
export function refresh(): Promise<void> {
  if (refreshing) {
    refreshAgain = true
    return refreshing
  }
  refreshing = (async () => {
    do {
      refreshAgain = false
      try {
        const answer = await plugin.request('tasks.list')
        // 先于任务写入：任务画出来时老任务就能认出来。
        set(reviewSinceAtom, answer.planReviewSince ?? null)
        if (JSON.stringify(answer.tasks) !== JSON.stringify(read(tasksAtom))) {
          set(tasksAtom, answer.tasks)
        }
        set(loadErrorAtom, answer.error ?? '')
      } catch (error) {
        set(loadErrorAtom, errorText(error))
      }
      set(loadedAtom, true)
    } while (refreshAgain)
    refreshing = null
  })()
  return refreshing
}

export function openCreate(): void {
  set(actionErrorAtom, '')
  set(draftAtom, { ...blankDraft(), formId: newFormId() })
}

export function openEdit(task: Task): void {
  set(actionErrorAtom, '')
  set(draftAtom, {
    id: task.id,
    title: task.title,
    source: task.source,
    priority: task.priority,
    status: task.status,
    planDate: task.planDate ?? '',
    dueDate: task.dueDate ?? '',
    description: task.description,
    needsRelease: task.needsRelease === true,
    formId: newFormId(),
    error: ''
  })
}

export function openSubCreate(taskId: string): void {
  set(actionErrorAtom, '')
  set(draftAtom, { ...blankDraft(), formId: newFormId(), sub: { taskId, subId: null } })
}

export function openSubEdit(taskId: string, item: SubTask): void {
  set(actionErrorAtom, '')
  set(draftAtom, {
    ...blankDraft(),
    formId: newFormId(),
    title: item.title,
    description: item.description,
    sub: { taskId, subId: item.id }
  })
}

/**
 * 主人进这个子任务后第一次在方案 / 原型页看到的内容，确认前拿它比较。
 * submittedAt 为空 = 当时还没提交过。
 */
export const seenPlanAtom = atom<{ subId: string; files: string; submittedAt: string } | null>(
  'subPlanSeen',
  null
)

export function openDetail(taskId: string, subId: string): void {
  set(seenPlanAtom, null)
  set(actionErrorAtom, '')
  set(detailTabAtom, 'progress')
  set(detailAtom, { taskId, subId })
}

export function closeDetail(): void {
  set(seenPlanAtom, null)
  set(actionErrorAtom, '')
  set(detailAtom, null)
}

export function cancelForm(): void {
  // 保存途中取消不删：后台可能正在用这些文件。
  const draft = read(draftAtom)
  if (draft && read(savingAtom) !== formIdOf(draft)) {
    discardUploads(draft.shots ?? [])
  }
  set(draftAtom, null)
}

export function patchDraft(patch: Partial<Draft>): void {
  update(draftAtom, (draft) => (draft ? { ...draft, ...patch, error: '' } : draft))
}

export async function changeStatus(id: string, status: TaskStatus): Promise<void> {
  try {
    await plugin.request('tasks.setStatus', { id, status })
    set(actionErrorAtom, '')
  } catch (error) {
    set(actionErrorAtom, errorText(error))
  }
  await refresh()
}

/** 只登记已发版，不执行发版。 */
export async function releaseTask(id: string): Promise<void> {
  try {
    await plugin.request('tasks.release', { id })
    set(actionErrorAtom, '')
  } catch (error) {
    set(actionErrorAtom, errorText(error))
  }
  await refresh()
}

/** 第一次按「删除」进入确认态；3 秒内再按一次才真正删除。 */
export async function pressArmed(id: string, remove: () => Promise<unknown>): Promise<void> {
  const arm = read(deleteArmAtom)
  const now = Date.now()
  if (arm && arm.id === id && now - arm.at <= DELETE_CONFIRM_MS) {
    set(deleteArmAtom, null)
    try {
      await remove()
      set(actionErrorAtom, '')
    } catch (error) {
      set(actionErrorAtom, errorText(error))
    }
    await refresh()
    return
  }
  armDelete(id)
}

/** 只进入确认态（菜单里再点一次「删除」也不会删）；3 秒从这里起计。 */
export function armDelete(id: string): void {
  const at = Date.now()
  set(deleteArmAtom, { id, at })
  scheduleDisarm(at, DELETE_CONFIRM_MS)
}

export function pressDelete(id: string): Promise<void> {
  return pressArmed(id, () => plugin.request('tasks.delete', { id }))
}

export function pressDeleteSub(taskId: string, subId: string): Promise<void> {
  return pressArmed(subId, async () => {
    await plugin.request('subtasks.delete', { taskId, subId })
    set(detailAtom, null)
  })
}

export async function changeSubStatus(
  taskId: string,
  subId: string,
  status: TaskStatus
): Promise<void> {
  try {
    await plugin.request('subtasks.update', { taskId, subId, patch: { status } })
    set(actionErrorAtom, '')
  } catch (error) {
    set(actionErrorAtom, errorText(error))
  }
  await refresh()
}

function scheduleDisarm(at: number, delay: number): void {
  setTimeout(() => {
    const current = read(deleteArmAtom)
    if (current && current.at === at) {
      set(deleteArmAtom, null)
    }
  }, delay)
}

/** 面板启动时调用：清掉已过期的删除确认，未过期的补上到期清除（渲染里不再取当前时间）。 */
export function expireDeleteArm(): void {
  const arm = read(deleteArmAtom)
  if (!arm) {
    return
  }
  const left = DELETE_CONFIRM_MS - (Date.now() - arm.at)
  if (left <= 0) {
    set(deleteArmAtom, null)
  } else {
    scheduleDisarm(arm.at, left)
  }
}

export function toggleExpanded(id: string): void {
  update(expandedAtom, (map) => ({ ...map, [id]: !map[id] }))
}

export function toggleClosedShown(taskId: string): void {
  update(closedShownAtom, (map) => ({ ...map, [taskId]: !map[taskId] }))
}

/** 列表里实际显示的任务（按当前筛选与排序）。 */
export function visibleTasks(): Task[] {
  const filter = {
    status: read(statusFilterAtom),
    priority: read(priorityFilterAtom),
    keyword: read(keywordAtom),
    assignee: read(assigneeFilterAtom)
  }
  return sortTasks(filterTasks(read(tasksAtom), filter), read(sortAtom))
}

export function today(): string {
  return formatLocalDate(new Date())
}

export { formatDateTime, isClosed }
