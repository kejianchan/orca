// <数据目录>/dispatch-accept.json：启用时间、插件记过的派发。写入都加跨进程锁、重读后只改自己那一条。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { errorCode, isRecord } from '../type-guards'
import { LOCK_SUFFIX, withLock } from './file-lock'

export const ACCEPT_FILE = 'dispatch-accept.json'

/**
 * writing：已发请求、结果未落实；recorded：记上了；
 * removed：自动记的被别处撤掉，不再自动补；undone：回到待补记，只能手动；
 * refused：自动记时被拒且原因不会变，重新完成前不再试。
 */
const ENTRY_STATES = ['writing', 'recorded', 'removed', 'undone', 'refused'] as const
export type SyncEntryState = (typeof ENTRY_STATES)[number]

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
  const { mode } = raw
  const state = ENTRY_STATES.find((known) => known === raw.state)
  if ((mode !== 'auto' && mode !== 'backfill') || !state) {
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

async function write(dataDir: string, state: SyncState): Promise<void> {
  const path = join(dataDir, ACCEPT_FILE)
  const tmp = `${path}.${Math.random().toString(36).slice(2, 8)}.tmp`
  await writeFile(tmp, `${JSON.stringify({ version: 1, ...state })}\n`, 'utf8')
  await rename(tmp, path)
}

/** 锁内读出最新内容（没有或损坏的按当前时间重新启用）交给 change，它返回 true 才写回。 */
async function update(dataDir: string, change: (state: SyncState) => boolean): Promise<SyncState> {
  await mkdir(dataDir, { recursive: true })
  return withLock(`${join(dataDir, ACCEPT_FILE)}${LOCK_SUFFIX}`, async () => {
    const known = await readSyncState(dataDir)
    const state = known ?? { enabledAt: new Date().toISOString(), entries: {} }
    if (change(state) || !known) {
      await write(dataDir, state)
    }
    return state
  })
}

/** 还没做完的写入（含建文件前的那次读），停用时等它们落盘。 */
const writing = new Set<Promise<unknown>>()

function tracked<T>(work: Promise<T>): Promise<T> {
  writing.add(work)
  const done = (): boolean => writing.delete(work)
  work.then(done, done)
  return work
}

export async function settleSyncWrites(): Promise<void> {
  await Promise.allSettled(writing)
}

/** 读记录文件，没有就建。 */
export function ensureSyncState(dataDir: string): Promise<SyncState> {
  return tracked((async () => (await readSyncState(dataDir)) ?? update(dataDir, () => false))())
}

/** 写入（null 为删除）一条，内存里的 state 一起改。 */
export async function putSyncEntry(
  dataDir: string,
  state: SyncState,
  id: string,
  entry: SyncEntry | null
): Promise<void> {
  const apply = (target: SyncState): boolean => {
    if (entry) {
      target.entries[id] = entry
    } else {
      delete target.entries[id]
    }
    return true
  }
  apply(state)
  await tracked(update(dataDir, apply))
}
