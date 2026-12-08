import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import type {
  SessionRelation,
  SessionRelationEnd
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
      relations.push({
        parent: entry.parent,
        child: entry.child,
        dispatchId: entry.dispatchId,
        recordedAt: entry.recordedAt
      })
    }
  }
  return relations
}

export function sessionRelationKey(relation: Pick<SessionRelation, 'parent' | 'child'>): string {
  return `${relation.parent.sessionId}\u0000${relation.child.sessionId}`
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

  /** True when the pair was new; a pair already recorded is left as first written. */
  async record(relation: SessionRelation): Promise<boolean> {
    const map = await this.load()
    const key = sessionRelationKey(relation)
    if (map.has(key)) {
      return false
    }
    map.set(key, relation)
    const file = JSON.stringify({ version: FILE_VERSION, relations: [...map.values()] })
    this.writes = this.writes
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[session-relations] could not persist relations:', error)
      })
    await this.writes
    return true
  }
}

let shared: SessionRelationStore | null = null

export function getSessionRelationStore(userDataPath: string): SessionRelationStore {
  shared ??= new SessionRelationStore(userDataPath)
  return shared
}
