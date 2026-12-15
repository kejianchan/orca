import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import type {
  ReviewBoardState,
  ReviewDispatchRecord,
  ReviewDispatchTarget,
  ReviewEntryBoardRecord,
  ReviewEntryRef
} from '../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'

const FILE_VERSION = 1
export const REVIEW_CHECKLIST_STATE_FILE = 'orchestration-board-review-checklists.json'
const MAX_DISPATCHES_PER_ENTRY = 20

function parseTarget(raw: unknown): ReviewDispatchTarget | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  if (value.kind === 'bot' && typeof value.botId === 'string') {
    return {
      kind: 'bot',
      botId: value.botId,
      botName: typeof value.botName === 'string' ? value.botName : value.botId,
      chat: value.chat === 'home' ? 'home' : 'new'
    }
  }
  if (
    value.kind === 'worker' &&
    typeof value.agent === 'string' &&
    typeof value.workspaceId === 'string'
  ) {
    return { kind: 'worker', agent: value.agent, workspaceId: value.workspaceId }
  }
  return null
}

function parseDispatch(raw: unknown): ReviewDispatchRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  const target = parseTarget(value.target)
  if (!target || typeof value.at !== 'number' || !Number.isFinite(value.at)) {
    return null
  }
  return {
    at: value.at,
    target,
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : null,
    checklist: typeof value.checklist === 'string' ? value.checklist : ''
  }
}

function parseEntry(raw: unknown): ReviewEntryBoardRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  if (typeof value.fingerprint !== 'string') {
    return null
  }
  const dispatches = Array.isArray(value.dispatches)
    ? value.dispatches.flatMap((dispatch) => parseDispatch(dispatch) ?? [])
    : []
  const wontfix =
    typeof value.wontfix === 'object' &&
    value.wontfix !== null &&
    typeof (value.wontfix as { at?: unknown }).at === 'number'
      ? { at: (value.wontfix as { at: number }).at }
      : null
  return { fingerprint: value.fingerprint, dispatches, wontfix }
}

/** The file's records; null when it is not a review state file at all. Broken entries are dropped. */
export function parseReviewBoardState(text: string): ReviewBoardState | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const workspaces =
    typeof parsed === 'object' && parsed !== null
      ? (parsed as { workspaces?: unknown }).workspaces
      : null
  if (typeof workspaces !== 'object' || workspaces === null || Array.isArray(workspaces)) {
    return null
  }
  const state: ReviewBoardState = {}
  for (const [rawId, rawEntries] of Object.entries(workspaces)) {
    const id = normalizeSessionRelationWorkspaceId(rawId)
    if (!id || typeof rawEntries !== 'object' || rawEntries === null) {
      continue
    }
    const entries: Record<string, ReviewEntryBoardRecord> = {}
    for (const [key, rawEntry] of Object.entries(rawEntries)) {
      const entry = parseEntry(rawEntry)
      if (entry) {
        entries[key] = entry
      }
    }
    state[id] = entries
  }
  return state
}

/**
 * The record an entry has: by its key, else (an entry that gained an id since it was dispatched from an older
 * checklist) by its fingerprint.
 */
export function findReviewEntryRecord(
  entries: Readonly<Record<string, ReviewEntryBoardRecord>> | undefined,
  ref: ReviewEntryRef
): ReviewEntryBoardRecord | null {
  if (!entries) {
    return null
  }
  const direct = entries[ref.key]
  if (direct) {
    return direct
  }
  return Object.values(entries).find((entry) => entry.fingerprint === ref.fingerprint) ?? null
}

/**
 * The board's records about review checklist entries, in the profile directory beside its workspace statuses:
 * which entries went to which bot or worker, and which the owner marked "won't fix". The checklist files are never
 * written here.
 */
export class ReviewChecklistStore {
  private loaded: Promise<ReviewBoardState> | null = null
  private writes: Promise<void> = Promise.resolve()

  constructor(private readonly userDataPath: string) {}

  private get path(): string {
    return join(this.userDataPath, REVIEW_CHECKLIST_STATE_FILE)
  }

  private load(): Promise<ReviewBoardState> {
    this.loaded ??= this.read()
    return this.loaded
  }

  private async read(): Promise<ReviewBoardState> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch {
      return {}
    }
    const state = parseReviewBoardState(text)
    if (!state) {
      await rename(this.path, `${this.path}.corrupt-${Date.now()}`).catch(() => {})
      return {}
    }
    return state
  }

  private persist(state: ReviewBoardState): Promise<void> {
    const file = JSON.stringify({ version: FILE_VERSION, workspaces: state })
    this.writes = this.writes
      .then(async () => {
        await mkdir(dirname(this.path), { recursive: true })
        await writeFileDurable(durableWriteTempPath(this.path), this.path, file)
      })
      .catch((error: unknown) => {
        console.warn('[orchestration-board] could not persist review checklist state:', error)
      })
    return this.writes
  }

  async list(): Promise<ReviewBoardState> {
    return structuredClone(await this.load())
  }

  private async update(
    workspaceId: string,
    refs: readonly ReviewEntryRef[],
    change: (entry: ReviewEntryBoardRecord) => void
  ): Promise<boolean> {
    const id = normalizeSessionRelationWorkspaceId(workspaceId)
    if (!id || refs.length === 0) {
      return false
    }
    const state = await this.load()
    const entries = (state[id] ??= {})
    for (const ref of refs) {
      const existing = findReviewEntryRecord(entries, ref)
      const entry = existing ?? { fingerprint: ref.fingerprint, dispatches: [], wontfix: null }
      // An entry found by fingerprint moves to its current key, so later reads find it directly.
      for (const [key, value] of Object.entries(entries)) {
        if (value === existing && key !== ref.key) {
          delete entries[key]
        }
      }
      entry.fingerprint = ref.fingerprint
      change(entry)
      entries[ref.key] = entry
    }
    await this.persist(state)
    return true
  }

  /** Records one dispatch of these entries; false when the workspace id names nothing. */
  recordDispatch(
    workspaceId: string,
    refs: readonly ReviewEntryRef[],
    dispatch: ReviewDispatchRecord
  ): Promise<boolean> {
    return this.update(workspaceId, refs, (entry) => {
      entry.dispatches = [...entry.dispatches, dispatch].slice(-MAX_DISPATCHES_PER_ENTRY)
    })
  }

  /** Sets or clears the owner's "won't fix" on these entries. */
  setWontfix(
    workspaceId: string,
    refs: readonly ReviewEntryRef[],
    wontfix: boolean,
    now: number = Date.now()
  ): Promise<boolean> {
    return this.update(workspaceId, refs, (entry) => {
      entry.wontfix = wontfix ? { at: now } : null
    })
  }
}

let shared: ReviewChecklistStore | null = null

export function getReviewChecklistStore(userDataPath: string): ReviewChecklistStore {
  shared ??= new ReviewChecklistStore(userDataPath)
  return shared
}
