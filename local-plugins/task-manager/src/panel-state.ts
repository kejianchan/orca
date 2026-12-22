// 面板状态与动作：atom + 只经 plugin.request('tasks.*') 访问数据。
import { atom, plugin, read, set, update } from 'orca'
import {
  isClosed,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus
} from './domain/task-model'
import {
  formatLocalDate,
  validateInput,
  type PriorityFilter,
  type SortKey,
  type StatusFilter
} from './domain/task-rules'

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
  error: string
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
export const sortAtom = atom<SortKey>('sort', 'due', { persist: 'plugin' })
export const keywordAtom = atom('keyword', '')

// 视图状态：表单草稿（null = 列表）、展开、删除确认。
// 草稿与展开用 plugin 作用域保存，未保存的表单重开面板仍在；删除确认带时间戳，过期即失效。
export const draftAtom = atom<Draft | null>('draft', null, { persist: 'plugin' })
export const expandedAtom = atom<Record<string, boolean>>('expanded', {}, { persist: 'plugin' })
export const deleteArmAtom = atom<{ id: string; at: number } | null>('deleteArm', null, {
  persist: 'plugin'
})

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
    error: ''
  }
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '操作失败，请重试'
}

export async function refresh(): Promise<void> {
  try {
    const answer = await plugin.request('tasks.list')
    set(tasksAtom, answer.tasks)
    set(loadErrorAtom, answer.error ?? '')
  } catch (error) {
    set(loadErrorAtom, errorText(error))
  }
  set(loadedAtom, true)
}

export function openCreate(): void {
  set(actionErrorAtom, '')
  set(draftAtom, blankDraft())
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
    error: ''
  })
}

export function cancelForm(): void {
  set(draftAtom, null)
}

export function patchDraft(patch: Partial<Draft>): void {
  update(draftAtom, (draft) => (draft ? { ...draft, ...patch, error: '' } : draft))
}

function toInput(draft: Draft): TaskInput {
  return {
    title: draft.title,
    source: draft.source,
    description: draft.description,
    priority: draft.priority,
    status: draft.status,
    planDate: draft.planDate,
    dueDate: draft.dueDate
  }
}

export async function saveDraft(): Promise<void> {
  const draft = read(draftAtom)
  if (!draft) {
    return
  }
  const input = toInput(draft)
  const checked = validateInput(input)
  if (!checked.ok) {
    set(draftAtom, { ...draft, error: checked.message })
    return
  }
  try {
    await (draft.id === null
      ? plugin.request('tasks.create', input)
      : plugin.request('tasks.update', { id: draft.id, patch: input }))
  } catch (error) {
    set(draftAtom, { ...draft, error: errorText(error) })
    return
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

/** 第一次按「删除」进入确认态；3 秒内再按一次才真正删除。 */
export async function pressDelete(id: string): Promise<void> {
  const arm = read(deleteArmAtom)
  const now = Date.now()
  if (arm && arm.id === id && now - arm.at <= DELETE_CONFIRM_MS) {
    set(deleteArmAtom, null)
    try {
      await plugin.request('tasks.delete', { id })
      set(actionErrorAtom, '')
    } catch (error) {
      set(actionErrorAtom, errorText(error))
    }
    await refresh()
    return
  }
  set(deleteArmAtom, { id, at: now })
  scheduleDisarm(now, DELETE_CONFIRM_MS)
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

export function today(): string {
  return formatLocalDate(new Date())
}

/** ISO 时间 -> 本机 `MM-DD HH:mm`。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export { isClosed }
