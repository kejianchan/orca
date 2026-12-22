// 面板状态与动作：atom + 只经 plugin.request('tasks.*') 访问数据。
import { atom, plugin, read, set, update } from 'orca'
import {
  isClosed,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus
} from './domain/task-model'
import type { BotInfo } from './protocol'
import {
  formatLocalDate,
  type AssigneeFilter,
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

// 指派（均不持久化，重开面板即清空）：Bot 列表缓存、待发选择、发送中、就地错误。
export type BotsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; bots: BotInfo[] }
  | { status: 'error'; message: string; code?: string }
export const botsAtom = atom<BotsState>('bots', { status: 'idle' })
/** 待发的指派选择：全局只有一份，所以同一时间只有一张卡片处于待发状态。 */
export const assignPickAtom = atom<{ id: string; bot: string } | null>('assignPick', null)
export const assigningAtom = atom<string | null>('assigning', null)
export const assignErrorAtom = atom<Record<string, string>>('assignError', {})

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

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined
  }
  return undefined
}

function errorText(error: unknown): string {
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

function setAssignError(id: string, message: string): void {
  update(assignErrorAtom, (map) => {
    const next = { ...map }
    if (message) {
      next[id] = message
    } else {
      delete next[id]
    }
    return next
  })
}

/**
 * 拉取 Bot 列表并缓存：面板启动时预取一次，失败后可手动重试。
 * 已有缓存时后台刷新，不切回加载态；刷新失败也保留旧列表。
 */
export async function loadBots(): Promise<void> {
  if (read(botsAtom).status !== 'ok') {
    set(botsAtom, { status: 'loading' })
  }
  try {
    const answer = await plugin.request('tasks.bots')
    set(botsAtom, { status: 'ok', bots: answer.bots })
  } catch (error) {
    if (read(botsAtom).status !== 'ok') {
      set(botsAtom, {
        status: 'error',
        message: errorText(error),
        code: errorCode(error)
      })
    }
  }
}

/** 下拉选中 / 改选 Bot：只更新这张卡片的待发对象，不发送；会顶掉别的卡片的待发选择。 */
export function pickBot(id: string, bot: string): void {
  if (read(assigningAtom) !== null) {
    return
  }
  setAssignError(id, '')
  set(assignPickAtom, { id, bot })
}

/** 点 ×：恢复未选状态。 */
export function cancelPick(id: string): void {
  if (read(assigningAtom) !== null) {
    return
  }
  if (read(assignPickAtom)?.id === id) {
    set(assignPickAtom, null)
  }
  setAssignError(id, '')
}

/** 点「派给 X」才真正发送；发送中不能重复点。失败保留选择方便重试，成功后清掉。 */
export async function sendAssign(id: string): Promise<void> {
  const pick = read(assignPickAtom)
  if (!pick || pick.id !== id || read(assigningAtom) !== null) {
    return
  }
  set(assigningAtom, id)
  setAssignError(id, '')
  try {
    await plugin.request('tasks.assign', { id, bot: pick.bot })
    set(assignPickAtom, null)
    await refresh()
  } catch (error) {
    setAssignError(id, errorText(error))
  }
  set(assigningAtom, null)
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
