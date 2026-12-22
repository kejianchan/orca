import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  isBoardWorkspaceStatusId,
  type BoardWorkspaceStatusId,
  type BoardWorkspaceStatusMap,
  type BoardWorkspaceStatusRecord
} from '../../shared/session-relations/board-workspace-status'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'

const FILE_VERSION = 1
export const BOARD_WORKSPACE_STATUS_FILE = 'orchestration-board-workspace-statuses.json'

function parseRecord(raw: unknown): BoardWorkspaceStatusRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const record = raw as Record<string, unknown>
  if (!isBoardWorkspaceStatusId(record.status)) {
    return null
  }
  return {
    status: record.status,
    updatedAt:
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : 0,
    source: record.source === 'dispatch' ? 'dispatch' : 'board'
  }
}

/** The file's statuses; null when it is not a status file at all. Unknown or broken entries are dropped. */
export function parseBoardWorkspaceStatuses(
  text: string
): Map<string, BoardWorkspaceStatusRecord> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }
  const statuses = 'statuses' in parsed ? parsed.statuses : undefined
  if (typeof statuses !== 'object' || statuses === null || Array.isArray(statuses)) {
    return null
  }
  const map = new Map<string, BoardWorkspaceStatusRecord>()
  for (const [rawId, rawRecord] of Object.entries(statuses)) {
    const id = normalizeSessionRelationWorkspaceId(rawId)
    const record = parseRecord(rawRecord)
    if (id && record) {
      map.set(id, record)
    }
  }
  return map
}

/**
 * The Orchestration Board's own per-workspace status, in the profile directory beside the relation records. Orca's
 * workspace status (`workspaceStatus`, `ui.workspaceStatuses`) is never read or written here.
 */
export class BoardWorkspaceStatusStore {
  private loaded: Promise<Map<string, BoardWorkspaceStatusRecord>> | null = null
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly userDataPath: string) {}

  private get path(): string {
    return join(this.userDataPath, BOARD_WORKSPACE_STATUS_FILE)
  }

  private load(): Promise<Map<string, BoardWorkspaceStatusRecord>> {
    this.loaded ??= this.read()
    return this.loaded
  }

  private async read(): Promise<Map<string, BoardWorkspaceStatusRecord>> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return new Map()
    }
    const map = parseBoardWorkspaceStatuses(text)
    if (!map) {
      // Keep the unreadable file aside so the next write cannot destroy what it held.
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`).catch(() => {})
      return new Map()
    }
    return map
  }

  private persist(map: Map<string, BoardWorkspaceStatusRecord>): Promise<void> {
    const file = JSON.stringify({ version: FILE_VERSION, statuses: Object.fromEntries(map) })
    this.writes = this.writes
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[orchestration-board] could not persist workspace statuses:', error)
      })
    return this.writes
  }

  async list(): Promise<BoardWorkspaceStatusMap> {
    return Object.fromEntries(await this.load())
  }

  /** The recorded status; null when the workspace has none (it shows the default). */
  async get(workspaceId: string): Promise<BoardWorkspaceStatusRecord | null> {
    const id = normalizeSessionRelationWorkspaceId(workspaceId)
    return id ? ((await this.load()).get(id) ?? null) : null
  }

  /** Records a workspace's status; false when the id names no workspace. */
  async set(
    workspaceId: string,
    status: BoardWorkspaceStatusId,
    source: BoardWorkspaceStatusRecord['source'],
    now: number = Date.now()
  ): Promise<boolean> {
    const id = normalizeSessionRelationWorkspaceId(workspaceId)
    if (!id) {
      return false
    }
    const map = await this.load()
    if (map.get(id)?.status === status) {
      return true
    }
    map.set(id, { status, updatedAt: now, source })
    await this.persist(map)
    return true
  }
}

let shared: BoardWorkspaceStatusStore | null = null

export function getBoardWorkspaceStatusStore(userDataPath: string): BoardWorkspaceStatusStore {
  shared ??= new BoardWorkspaceStatusStore(userDataPath)
  return shared
}
