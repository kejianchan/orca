import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  isSessionRelationAwaiting,
  type SessionRelation,
  type SessionRelationEnd,
  type SessionRelationFinalState,
  type SessionRelationManualPrevious,
  type SessionRelationManualState
} from '../../shared/session-relations/session-relation-types'

const FILE_VERSION = 1
export const SESSION_RELATIONS_FILE = 'session-relations.json'

function isEnd(value: unknown): value is SessionRelationEnd {
  return (
    typeof value === 'object' &&
    value !== null &&
    'agent' in value &&
    typeof value.agent === 'string' &&
    'sessionId' in value &&
    typeof value.sessionId === 'string'
  )
}

function parseFinalState(value: unknown): SessionRelationFinalState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const status = 'status' in value ? value.status : undefined
  const endedAt = 'endedAt' in value ? value.endedAt : undefined
  if (
    (status !== 'completed' && status !== 'failed' && status !== 'circuit_broken') ||
    typeof endedAt !== 'number'
  ) {
    return undefined
  }
  const failureReason =
    'failureReason' in value && typeof value.failureReason === 'string'
      ? value.failureReason
      : undefined
  const awaiting =
    status === 'completed' && 'awaiting' in value && isSessionRelationAwaiting(value.awaiting)
      ? value.awaiting
      : undefined
  return {
    status,
    endedAt,
    ...(failureReason ? { failureReason } : {}),
    ...(awaiting ? { awaiting } : {})
  }
}

function parseManualPrevious(value: unknown): SessionRelationManualPrevious | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const status = 'status' in value ? value.status : undefined
  if (
    status !== 'completed' &&
    status !== 'failed' &&
    status !== 'circuit_broken' &&
    status !== 'archived'
  ) {
    return undefined
  }
  const failureReason =
    'failureReason' in value && typeof value.failureReason === 'string'
      ? value.failureReason
      : undefined
  const awaiting =
    status === 'completed' && 'awaiting' in value && isSessionRelationAwaiting(value.awaiting)
      ? value.awaiting
      : undefined
  return {
    status,
    ...(failureReason ? { failureReason } : {}),
    ...(awaiting ? { awaiting } : {})
  }
}

function parseManualState(value: unknown): SessionRelationManualState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const markedAt = 'markedAt' in value ? value.markedAt : undefined
  const previous = 'previous' in value ? parseManualPrevious(value.previous) : undefined
  if (
    !('status' in value) ||
    value.status !== 'completed' ||
    typeof markedAt !== 'number' ||
    !previous
  ) {
    return undefined
  }
  return { status: 'completed', markedAt, source: 'board', previous }
}

function parseRelations(text: string): SessionRelation[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('relations' in parsed) ||
    !Array.isArray(parsed.relations)
  ) {
    return null
  }
  const relations: SessionRelation[] = []
  for (const entry of parsed.relations) {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      'parent' in entry &&
      isEnd(entry.parent) &&
      'child' in entry &&
      isEnd(entry.child) &&
      'dispatchId' in entry &&
      typeof entry.dispatchId === 'string' &&
      'recordedAt' in entry &&
      typeof entry.recordedAt === 'number'
    ) {
      // Files written before final states existed have no such field; they read as they always did.
      const finalState = 'finalState' in entry ? parseFinalState(entry.finalState) : undefined
      const manualState = 'manualState' in entry ? parseManualState(entry.manualState) : undefined
      // Only a record that names its coordinator chat keeps that chat's workspace.
      const parentOrcaSessionId =
        'parentOrcaSessionId' in entry && typeof entry.parentOrcaSessionId === 'string'
          ? entry.parentOrcaSessionId
          : undefined
      const parentWorkspaceId =
        parentOrcaSessionId &&
        'parentWorkspaceId' in entry &&
        typeof entry.parentWorkspaceId === 'string'
          ? entry.parentWorkspaceId
          : undefined
      relations.push({
        parent: entry.parent,
        child: entry.child,
        dispatchId: entry.dispatchId,
        recordedAt: entry.recordedAt,
        ...(parentOrcaSessionId ? { parentOrcaSessionId } : {}),
        ...(parentWorkspaceId ? { parentWorkspaceId } : {}),
        ...(finalState ? { finalState } : {}),
        ...(manualState ? { manualState } : {})
      })
    }
  }
  return relations
}

/**
 * One record per dispatch. Files written while records were kept once per parent→child pair hold only that pair's
 * first dispatch; they read unchanged, and later dispatches of the pair are added beside them.
 */
export function sessionRelationKey(relation: Pick<SessionRelation, 'dispatchId'>): string {
  return relation.dispatchId
}

/** Append-only relation records in the profile directory; outside orchestration.db, so its retention never touches them. */
export class SessionRelationStore {
  private loaded: Promise<Map<string, SessionRelation>> | null = null
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly userDataPath: string) {}

  private get path(): string {
    return join(this.userDataPath, SESSION_RELATIONS_FILE)
  }

  private load(): Promise<Map<string, SessionRelation>> {
    this.loaded ??= this.read()
    return this.loaded
  }

  private async read(): Promise<Map<string, SessionRelation>> {
    const map = new Map<string, SessionRelation>()
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return map
    }
    const relations = parseRelations(text)
    if (!relations) {
      // Keep the unreadable file aside so the next write cannot destroy what it held.
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`).catch(() => {})
      return map
    }
    for (const relation of relations) {
      map.set(sessionRelationKey(relation), relation)
    }
    return map
  }

  async list(): Promise<SessionRelation[]> {
    return [...(await this.load()).values()]
  }

  private persist(map: Map<string, SessionRelation>): Promise<void> {
    const file = JSON.stringify({ version: FILE_VERSION, relations: [...map.values()] })
    this.writes = this.writes
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[session-relations] could not persist relations:', error)
      })
    return this.writes
  }

  /** True when the dispatch was new; a dispatch already recorded is left as first written. */
  async record(relation: SessionRelation): Promise<boolean> {
    return (await this.recordMany([relation])) > 0
  }

  /** Adds the dispatches not recorded yet in one write; returns how many were new. */
  async recordMany(relations: readonly SessionRelation[]): Promise<number> {
    const map = await this.load()
    let added = 0
    for (const relation of relations) {
      const key = sessionRelationKey(relation)
      if (map.has(key)) {
        continue
      }
      map.set(key, relation)
      added++
    }
    if (added > 0) {
      await this.persist(map)
    }
    return added
  }

  /** Adds the final state to recorded dispatches that have none yet; nothing else on a record changes. Returns how many were filled. */
  async setFinalStates(
    entries: readonly {
      dispatchId: string
      finalState: SessionRelationFinalState
    }[]
  ): Promise<number> {
    const map = await this.load()
    let filled = 0
    for (const entry of entries) {
      const key = sessionRelationKey(entry)
      const existing = map.get(key)
      if (!existing || existing.finalState) {
        continue
      }
      map.set(key, { ...existing, finalState: entry.finalState })
      filled++
    }
    if (filled > 0) {
      await this.persist(map)
    }
    return filled
  }

  /**
   * Fills which Orca chat sent recorded dispatches, and that chat's workspace, where a record lacks them; a chat
   * already recorded is never replaced, and a workspace is only added to the same chat. Returns how many changed.
   */
  async setParentChats(
    entries: readonly {
      dispatchId: string
      parentOrcaSessionId: string
      parentWorkspaceId?: string | null
    }[]
  ): Promise<number> {
    const map = await this.load()
    let filled = 0
    for (const entry of entries) {
      const key = sessionRelationKey(entry)
      const existing = map.get(key)
      const chatId = existing?.parentOrcaSessionId ?? entry.parentOrcaSessionId
      const workspace = existing?.parentWorkspaceId ?? entry.parentWorkspaceId ?? undefined
      // A recorded chat is never replaced, and a record already holding both stays as it is.
      const unchanged =
        existing?.parentOrcaSessionId === chatId && existing.parentWorkspaceId === workspace
      if (!existing || !chatId || chatId !== entry.parentOrcaSessionId || unchanged) {
        continue
      }
      map.set(key, {
        ...existing,
        parentOrcaSessionId: entry.parentOrcaSessionId,
        ...(workspace ? { parentWorkspaceId: workspace } : {})
      })
      filled++
    }
    if (filled > 0) {
      await this.persist(map)
    }
    return filled
  }

  /** Sets, replacing any earlier one, or with null removes, a recorded dispatch's board override; false when the dispatch is not recorded. */
  async setManualState(
    dispatchId: string,
    manualState: SessionRelationManualState | null
  ): Promise<boolean> {
    const map = await this.load()
    const key = sessionRelationKey({ dispatchId })
    const existing = map.get(key)
    if (!existing) {
      return false
    }
    if (manualState) {
      map.set(key, { ...existing, manualState })
    } else if (existing.manualState) {
      const { manualState: _removed, ...rest } = existing
      map.set(key, rest)
    } else {
      return true
    }
    await this.persist(map)
    return true
  }
}

let shared: SessionRelationStore | null = null

export function getSessionRelationStore(userDataPath: string): SessionRelationStore {
  shared ??= new SessionRelationStore(userDataPath)
  return shared
}
