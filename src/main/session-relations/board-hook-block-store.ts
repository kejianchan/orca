import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  hookBlockSourceKey,
  type SessionHookBlock,
  type SessionHookBlockEntry
} from '../../shared/session-relations/session-hook-block'

const FILE_VERSION = 1
export const BOARD_HOOK_BLOCK_FILE = 'orchestration-board-hook-blocks.json'
const RECORDS_PER_SESSION = 20
const SEEN_PER_SESSION = 50
/** Blocks with the same reason this close together are one event to the board. */
export const HOOK_BLOCK_MERGE_WINDOW_MS = 2 * 60_000

export type StoredHookBlock = SessionHookBlock & {
  firstAt: number
  /** The worker's open dispatch when it was blocked; the board attaches the mark to that dispatch. */
  dispatchId?: string
  dismissedAt?: number
}

type SessionState = { records: StoredHookBlock[]; seen: string[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseState(text: string): Map<string, SessionState> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.sessions)) {
    return null
  }
  const map = new Map<string, SessionState>()
  for (const [id, raw] of Object.entries(parsed.sessions)) {
    if (isRecord(raw) && Array.isArray(raw.records) && Array.isArray(raw.seen)) {
      // The file is this store's own writing; its rows are trusted once the shape is right.
      map.set(id, { records: raw.records, seen: raw.seen })
    }
  }
  return map
}

/** The board's own record of blocked session inputs, in the profile directory beside the relation records. */
export class BoardHookBlockStore {
  private readonly sessions = new Map<string, SessionState>()
  private writes: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  /** Resolves once the saved file is read; every other method runs after it. */
  readonly ready: Promise<void>

  constructor(private readonly userDataPath: string) {
    this.ready = this.load()
  }

  private get path(): string {
    return join(this.userDataPath, BOARD_HOOK_BLOCK_FILE)
  }

  private async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return
    }
    const map = parseState(text)
    if (!map) {
      // Keep the unreadable file aside so the next write cannot destroy what it held.
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`).catch(() => {})
      return
    }
    for (const [id, state] of map) {
      this.sessions.set(id, state)
    }
  }

  private persist(): void {
    const file = JSON.stringify({
      version: FILE_VERSION,
      sessions: Object.fromEntries(this.sessions)
    })
    this.writes = this.writes
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[orchestration-board] could not persist hook blocks:', error)
      })
  }

  private changed(): void {
    this.persist()
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.warn('[orchestration-board] hook block listener failed:', error)
      }
    }
  }

  private state(sessionId: string): SessionState {
    let state = this.sessions.get(sessionId)
    if (!state) {
      state = { records: [], seen: [] }
      this.sessions.set(sessionId, state)
    }
    return state
  }

  /** Resolves once every change so far is on disk. */
  flush(): Promise<void> {
    return this.writes
  }

  /** Runs after each change; returns its unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Claims the blocked row for handling; false when it was already handled, before or after a restart. */
  claim(sessionId: string, itemId: string): boolean {
    const state = this.state(sessionId)
    if (state.seen.includes(itemId)) {
      return false
    }
    state.seen.push(itemId)
    state.seen.splice(0, Math.max(0, state.seen.length - SEEN_PER_SESSION))
    this.persist()
    return true
  }

  /** Counts this block into the session's undismissed record of the same delivery and reason, if one is recent enough. */
  merge(
    sessionId: string,
    reason: string,
    now: number,
    delivery: Pick<SessionHookBlock, 'inputKind' | 'source'>
  ): boolean {
    const latest = this.sessions.get(sessionId)?.records.at(-1)
    if (
      !latest ||
      latest.dismissedAt !== undefined ||
      latest.reason !== reason ||
      hookBlockSourceKey(latest.inputKind, latest.source) !==
        hookBlockSourceKey(delivery.inputKind, delivery.source) ||
      now - latest.latestAt > HOOK_BLOCK_MERGE_WINDOW_MS
    ) {
      return false
    }
    latest.count += 1
    latest.latestAt = now
    this.changed()
    return true
  }

  add(sessionId: string, record: StoredHookBlock): void {
    const state = this.state(sessionId)
    state.records.push(record)
    state.records.splice(0, Math.max(0, state.records.length - RECORDS_PER_SESSION))
    this.changed()
  }

  /** Dismisses the session's current record; false when it has none. */
  clear(sessionId: string, now: number = Date.now()): boolean {
    const latest = this.sessions.get(sessionId)?.records.at(-1)
    if (!latest || latest.dismissedAt !== undefined) {
      return false
    }
    latest.dismissedAt = now
    this.changed()
    return true
  }

  /** Each session's current undismissed record. */
  active(): (SessionHookBlockEntry & { dispatchId?: string })[] {
    const entries: (SessionHookBlockEntry & { dispatchId?: string })[] = []
    for (const [sessionId, state] of this.sessions) {
      const latest = state.records.at(-1)
      if (latest && latest.dismissedAt === undefined) {
        const { firstAt: _first, dismissedAt: _dismissed, ...view } = latest
        entries.push({ ...view, sessionId })
      }
    }
    return entries
  }
}

let shared: BoardHookBlockStore | null = null

export function getBoardHookBlockStore(userDataPath: string): BoardHookBlockStore {
  shared ??= new BoardHookBlockStore(userDataPath)
  return shared
}
