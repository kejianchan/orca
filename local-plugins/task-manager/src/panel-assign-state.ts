// 指派的状态与动作（任务与子任务共用）。
import { atom, plugin, read, set, update } from 'orca'
import type { BotInfo } from './protocol'
import { errorText, refresh } from './panel-state'

// 指派（均不持久化，重开面板即清空）：Bot 列表缓存、待发选择、发送中、就地错误。
export type BotsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; bots: BotInfo[] }
  | { status: 'error'; message: string; code?: string }
export const botsAtom = atom<BotsState>('bots', { status: 'idle' })
/**
 * 待发的指派选择：全局只有一份，所以同一时间只有一处处于待发状态。
 * id 是任务或子任务的 id；子任务另带父任务 taskId。
 */
export const assignPickAtom = atom<{ id: string; bot: string; taskId?: string } | null>(
  'assignPick',
  null
)
export const assigningAtom = atom<string | null>('assigning', null)
export const assignErrorAtom = atom<Record<string, string>>('assignError', {})

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined
  }
  return undefined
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
export function pickBot(id: string, bot: string, taskId?: string): void {
  if (read(assigningAtom) !== null) {
    return
  }
  setAssignError(id, '')
  set(assignPickAtom, taskId === undefined ? { id, bot } : { id, bot, taskId })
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
    await (pick.taskId === undefined
      ? plugin.request('tasks.assign', { id, bot: pick.bot })
      : plugin.request('subtasks.assign', { taskId: pick.taskId, subId: id, bot: pick.bot }))
    set(assignPickAtom, null)
    await refresh()
  } catch (error) {
    setAssignError(id, errorText(error))
  }
  set(assigningAtom, null)
}
