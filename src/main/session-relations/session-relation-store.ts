import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import type {
  SessionRelation,
  SessionRelationAcceptance,
  SessionRelationFinalState,
  SessionRelationHelperDecision,
  SessionRelationManualState
} from '../../shared/session-relations/session-relation-types'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'
import { parseRelations } from './session-relation-record-parse'

const FILE_VERSION = 1
export const SESSION_RELATIONS_FILE = 'session-relations.json'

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

  /**
   * Fills the workspace a recorded dispatch's worker ran in, where a record lacks it; a recorded workspace is never
   * replaced. Returns how many changed.
   */
  async setChildWorkspaces(
    entries: readonly { dispatchId: string; childWorkspaceId: string }[]
  ): Promise<number> {
    const map = await this.load()
    let filled = 0
    for (const entry of entries) {
      const key = sessionRelationKey(entry)
      const existing = map.get(key)
      const workspace = normalizeSessionRelationWorkspaceId(entry.childWorkspaceId)
      if (!existing || existing.childWorkspaceId || !workspace) {
        continue
      }
      map.set(key, { ...existing, childWorkspaceId: workspace })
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

  /**
   * Fills which follow-up dispatch took a recorded dispatch's work over, where a record lacks it. A record that
   * already names one keeps it. Returns how many changed.
   */
  async setFollowUps(
    entries: readonly { dispatchId: string; followUpDispatchId: string }[]
  ): Promise<number> {
    const map = await this.load()
    let filled = 0
    for (const entry of entries) {
      const key = sessionRelationKey(entry)
      const existing = map.get(key)
      if (!existing || existing.followUpDispatchId) {
        continue
      }
      map.set(key, { ...existing, followUpDispatchId: entry.followUpDispatchId })
      filled++
    }
    if (filled > 0) {
      await this.persist(map)
    }
    return filled
  }

  /** One write for many records; `change` returns undefined to leave one as it is. */
  private async updateEach<Entry extends { dispatchId: string }>(
    entries: readonly Entry[],
    change: (existing: SessionRelation, entry: Entry) => SessionRelation | undefined
  ): Promise<number> {
    const map = await this.load()
    let changed = 0
    for (const entry of entries) {
      const key = sessionRelationKey(entry)
      const existing = map.get(key)
      const next = existing && change(existing, entry)
      if (next) {
        map.set(key, next)
        changed++
      }
    }
    if (changed > 0) {
      await this.persist(map)
    }
    return changed
  }

  /** Replaces a record's follow-up link with a later recorded one; returns how many changed. */
  bridgeFollowUps(
    entries: readonly { dispatchId: string; followUpDispatchId: string }[]
  ): Promise<number> {
    return this.updateEach(entries, (existing, { followUpDispatchId }) =>
      existing.followUpDispatchId === followUpDispatchId
        ? undefined
        : { ...existing, followUpDispatchId }
    )
  }

  /** Marks or unmarks that every follow-up of a recorded dispatch failed; returns how many changed. */
  setFollowUpFailed(entries: readonly { dispatchId: string; failed: boolean }[]): Promise<number> {
    return this.updateEach(entries, (existing, { failed }) => {
      const { followUpFailed, ...rest } = existing
      if (Boolean(followUpFailed) === failed) {
        return undefined
      }
      return failed ? { ...rest, followUpFailed: true } : rest
    })
  }

  /** Keeps what a follow-up said about a recorded delivery; returns how many changed. */
  setReviewDecisions(
    entries: readonly { dispatchId: string; reviewDecision: 'changes' | 'undecided' }[]
  ): Promise<number> {
    return this.updateEach(entries, (existing, { reviewDecision }) =>
      existing.reviewDecision === reviewDecision ? undefined : { ...existing, reviewDecision }
    )
  }

  /** Replaces the open helper decisions kept with each recorded dispatch; an empty list removes them. */
  setHelperDecisions(
    entries: readonly { dispatchId: string; helperDecisions: SessionRelationHelperDecision[] }[]
  ): Promise<number> {
    return this.updateEach(entries, (existing, { helperDecisions }) => {
      if (JSON.stringify(existing.helperDecisions ?? []) === JSON.stringify(helperDecisions)) {
        return undefined
      }
      const { helperDecisions: _replaced, ...rest } = existing
      return helperDecisions.length > 0 ? { ...rest, helperDecisions } : rest
    })
  }

  /**
   * Removes a dispatch's acceptance copy when `decide` says so. `decide` reads the copy as it stands (undefined when
   * there is none or no record) and runs in the same synchronous step as the removal, so no other writer lands in
   * between.
   */
  async removeAcceptanceIf(
    dispatchId: string,
    decide: (copy: SessionRelationAcceptance | undefined) => boolean
  ): Promise<void> {
    const map = await this.load()
    const key = sessionRelationKey({ dispatchId })
    const existing = map.get(key)
    if (!decide(existing?.acceptance) || !existing?.acceptance) {
      return
    }
    const { acceptance: _removed, ...rest } = existing
    map.set(key, rest)
    await this.persist(map)
  }

  /**
   * Sets, or with null removes, a recorded dispatch's acceptance copy. An existing acceptance is kept rather than
   * replaced, so a repeated accept keeps the first time. False when the dispatch is not recorded.
   */
  async setAcceptance(
    dispatchId: string,
    acceptance: SessionRelationAcceptance | null
  ): Promise<boolean> {
    const map = await this.load()
    const key = sessionRelationKey({ dispatchId })
    const existing = map.get(key)
    if (!existing) {
      return false
    }
    if (acceptance) {
      if (existing.acceptance) {
        return true
      }
      map.set(key, { ...existing, acceptance })
    } else if (existing.acceptance) {
      const { acceptance: _removed, ...rest } = existing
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
