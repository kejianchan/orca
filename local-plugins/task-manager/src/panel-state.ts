// 面板状态与动作：atom + 只经 plugin.request('tasks.*') 访问数据。
import { atom, plugin, read, set, update } from 'orca'
import {
  isClosed,
  type SubTask,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus
} from './domain/task-model'
import {
  formatLocalDate,
  type AssigneeFilter,
  validateInput,
  filterTasks,
  sortTasks,
  type PriorityFilter,
  type SortKey,
  type StatusFilter
} from './domain/task-rules'
import {
  discardUploads,
  newFormId,
  savingAtom,
  toInput,
  toShotInput,
  type DraftShot
} from './panel-draft'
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

/** 打开中的子任务详情；null = 列表。 */
export const detailAtom = atom<{ taskId: string; subId: string } | null>('detail', null, {
  persist: 'plugin'
})
export const detailTabAtom = atom('detailTab', 'progress')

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

export function openDetail(taskId: string, subId: string): void {
  set(actionErrorAtom, '')
  set(detailTabAtom, 'progress')
  set(detailAtom, { taskId, subId })
}

export function closeDetail(): void {
  set(actionErrorAtom, '')
  set(detailAtom, null)
}

export function cancelForm(): void {
  // 保存途中取消不删：后台可能正在用这些文件。
  if (!read(savingAtom)) {
    discardUploads(read(draftAtom)?.shots ?? [])
  }
  set(draftAtom, null)
}

export function patchDraft(patch: Partial<Draft>): void {
  update(draftAtom, (draft) => (draft ? { ...draft, ...patch, error: '' } : draft))
}

function sendDraft(draft: Draft, base: TaskInput): Promise<unknown> {
  const shots = draft.shots ? { shots: draft.shots.map(toShotInput) } : {}
  const input = { ...base, ...shots }
  if (!draft.sub) {
    return draft.id === null
      ? plugin.request('tasks.create', input)
      : plugin.request('tasks.update', { id: draft.id, patch: input })
  }
  const { taskId, subId } = draft.sub
  const { title, description } = draft
  return subId === null
    ? plugin.request('subtasks.create', { taskId, title, description, ...shots })
    : plugin.request('subtasks.update', {
        taskId,
        subId,
        patch: { title, description, ...shots }
      })
}

export async function saveDraft(): Promise<void> {
  const draft = read(draftAtom)
  if (!draft || read(savingAtom)) {
    return
  }
  const input = toInput(draft)
  const checked = validateInput(input)
  if (!checked.ok) {
    set(draftAtom, { ...draft, error: checked.message })
    return
  }
  set(savingAtom, true)
  try {
    await sendDraft(draft, input)
  } catch (error) {
    // 保留保存途中新加的图。
    update(draftAtom, (current) => ({ ...(current ?? draft), error: errorText(error) }))
    return
  } finally {
    set(savingAtom, false)
  }
  set(draftAtom, null)
  await refresh()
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
