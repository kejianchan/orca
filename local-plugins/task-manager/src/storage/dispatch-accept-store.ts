// <数据目录>/dispatch-accept.json：启用时间、插件记过的派发。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errorCode, isRecord } from '../type-guards'

export const ACCEPT_FILE = 'dispatch-accept.json'

/**
 * writing：已发请求、结果未落实；recorded：记上了；
 * removed：自动记的被别处撤掉，不再自动补；undone：回到待补记，只能手动。
 */
export type SyncEntryState = 'writing' | 'recorded' | 'removed' | 'undone'

export type SyncEntry = {
  /** 作为依据的子任务 id。 */
  subtasks: string[]
  /** 子任务 id → 记录时它变为已完成的时间；变了说明离开过已完成又重新完成。 */
  doneAt: Record<string, number>
  at: string
  mode: 'auto' | 'backfill'
  state: SyncEntryState
}

export type SyncState = { enabledAt: string; entries: Record<string, SyncEntry> }

function toEntry(raw: unknown): SyncEntry | null {
  if (!isRecord(raw) || !Array.isArray(raw.subtasks) || !isRecord(raw.doneAt)) {
    return null
  }
  const { mode, state } = raw
  if (
    (mode !== 'auto' && mode !== 'backfill') ||
    (state !== 'writing' && state !== 'recorded' && state !== 'removed' && state !== 'undone')
  ) {
    return null
  }
  const doneAt: Record<string, number> = {}
  for (const [id, at] of Object.entries(raw.doneAt)) {
    if (typeof at === 'number') {
      doneAt[id] = at
    }
  }
  return {
    subtasks: raw.subtasks.filter((id): id is string => typeof id === 'string'),
    doneAt,
    at: typeof raw.at === 'string' ? raw.at : '',
    mode,
    state
  }
}

/** 没有文件或内容损坏为 null（要按当前时间重新启用）；读不了抛错，不能当成没有。 */
export async function readSyncState(dataDir: string): Promise<SyncState | null> {
  let text: string
  try {
    text = await readFile(join(dataDir, ACCEPT_FILE), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (
    !isRecord(parsed) ||
    typeof parsed.enabledAt !== 'string' ||
    Number.isNaN(Date.parse(parsed.enabledAt)) ||
    !isRecord(parsed.entries)
  ) {
    return null
  }
  const entries: Record<string, SyncEntry> = {}
  for (const [id, raw] of Object.entries(parsed.entries)) {
    const entry = toEntry(raw)
    if (entry) {
      entries[id] = entry
    }
  }
  return { enabledAt: parsed.enabledAt, entries }
}

export async function writeSyncState(dataDir: string, state: SyncState): Promise<void> {
  const path = join(dataDir, ACCEPT_FILE)
  await mkdir(dataDir, { recursive: true })
  const tmp = `${path}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(tmp, `${JSON.stringify({ version: 1, ...state })}\n`, 'utf8')
  await rename(tmp, path)
}
