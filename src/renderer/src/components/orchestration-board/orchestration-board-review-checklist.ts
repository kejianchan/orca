// How the Orchestration Board reads reviewer checklists: which workspace each one belongs to, what state each entry
// is in (combining the reviewer's marks, the board's own records and the bot items that report on it), the three
// groups it shows, and the message a dispatch sends. Pure functions; the provider and components hold no rules.
import type {
  ReviewChecklistEntry,
  ReviewGroupId,
  ReviewLevel
} from '../../../../shared/session-relations/review-checklist'
import type {
  ReviewBoardState,
  ReviewChecklistFile,
  ReviewEntryBoardRecord,
  ReviewEntryRef,
  ReviewItemProgress
} from '../../../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'
import { boardWorkspaceKey } from './orchestration-board-workspace'

/**
 * `open` nothing happened yet; `dispatched` sent to a bot or agent; `in-progress` an item linking the checklist
 * names it; `handled` that item is done (until the reviewer re-reviews); `fixed` the reviewer's [x]; `wontfix` the
 * owner's [~] in the file or "won't fix" on the board.
 */
export type BoardReviewEntryState =
  | 'open'
  | 'dispatched'
  | 'in-progress'
  | 'handled'
  | 'fixed'
  | 'wontfix'

export type BoardReviewEntry = {
  entry: ReviewChecklistEntry
  state: BoardReviewEntryState
  record: ReviewEntryBoardRecord | null
  progress: ReviewItemProgress | null
  /** Where a won't-fix came from: the file's [~] cannot be undone on the board. */
  wontfixBy: 'file' | 'board' | null
}

/** A workspace as the board knows it, for matching checklists to it. */
export type BoardReviewWorkspace = { key: string; name: string; path: string | null }

const UNHANDLED: ReadonlySet<BoardReviewEntryState> = new Set(['open', 'dispatched', 'in-progress'])

export function isReviewEntryUnhandled(state: BoardReviewEntryState): boolean {
  return UNHANDLED.has(state)
}

function lastPathPart(path: string | null): string | null {
  return path
    ? (path
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .at(-1) ?? null)
    : null
}

/**
 * The board workspace key of each checklist: the front matter's workspace, else the one workspace whose name or
 * directory name equals the file's workspace name. A name two workspaces share matches neither.
 */
export function attachReviewChecklists(
  files: readonly ReviewChecklistFile[],
  workspaces: readonly BoardReviewWorkspace[]
): Map<string, ReviewChecklistFile[]> {
  const out = new Map<string, ReviewChecklistFile[]>()
  const byName = new Map<string, string[]>()
  for (const workspace of workspaces) {
    for (const name of new Set([workspace.name, lastPathPart(workspace.path)])) {
      if (name) {
        byName.set(name, [...(byName.get(name) ?? []), workspace.key])
      }
    }
  }
  for (const file of files) {
    const { checklist } = file
    let key = checklist.workspace ? boardWorkspaceKey(checklist.workspace) : null
    if (!key) {
      const candidates = [...new Set(byName.get(checklist.workspaceName) ?? [])]
      key = candidates.length === 1 ? candidates[0] : null
    }
    if (key) {
      out.set(key, [...(out.get(key) ?? []), file])
    }
  }
  for (const list of out.values()) {
    list.sort(
      (a, b) =>
        (b.checklist.reviewedAt ?? '').localeCompare(a.checklist.reviewedAt ?? '') ||
        b.modifiedAt - a.modifiedAt
    )
  }
  return out
}

/** The board's records for a workspace, by its relation-record id. */
export function reviewRecordsOf(
  state: ReviewBoardState,
  workspaceKey: string
): Readonly<Record<string, ReviewEntryBoardRecord>> | undefined {
  const id = normalizeSessionRelationWorkspaceId(workspaceKey)
  return id ? state[id] : undefined
}

function recordOf(
  records: Readonly<Record<string, ReviewEntryBoardRecord>> | undefined,
  entry: ReviewChecklistEntry
): ReviewEntryBoardRecord | null {
  if (!records) {
    return null
  }
  return (
    records[entry.key] ??
    Object.values(records).find((record) => record.fingerprint === entry.fingerprint) ??
    null
  )
}

/** Per entry id, the newest item that reports on it across every checklist of the workspace. */
export function reviewProgressById(
  files: readonly ReviewChecklistFile[]
): Map<string, ReviewItemProgress> {
  const out = new Map<string, ReviewItemProgress>()
  for (const file of files) {
    for (const progress of file.progress) {
      const known = out.get(progress.id)
      if (!known || known.itemNumber < progress.itemNumber) {
        out.set(progress.id, progress)
      }
    }
  }
  return out
}

/** One entry's state. The reviewer's marks in the file come first: [x] is final, [~] is the owner's. */
export function reviewEntryState(
  entry: ReviewChecklistEntry,
  record: ReviewEntryBoardRecord | null,
  progress: ReviewItemProgress | null
): Pick<BoardReviewEntry, 'state' | 'wontfixBy'> {
  if (entry.mark === 'fixed') {
    return { state: 'fixed', wontfixBy: null }
  }
  if (entry.mark === 'wontfix') {
    return { state: 'wontfix', wontfixBy: 'file' }
  }
  if (record?.wontfix) {
    return { state: 'wontfix', wontfixBy: 'board' }
  }
  if (progress) {
    return { state: progress.itemStatus === 'done' ? 'handled' : 'in-progress', wontfixBy: null }
  }
  return { state: record && record.dispatches.length > 0 ? 'dispatched' : 'open', wontfixBy: null }
}

export function buildBoardReviewEntries(
  file: ReviewChecklistFile,
  records: Readonly<Record<string, ReviewEntryBoardRecord>> | undefined,
  progressById: ReadonlyMap<string, ReviewItemProgress>
): BoardReviewEntry[] {
  return file.checklist.entries.map((entry) => {
    const record = recordOf(records, entry)
    const progress = entry.id ? (progressById.get(entry.id) ?? null) : null
    return { entry, record, progress, ...reviewEntryState(entry, record, progress) }
  })
}

export function countUnhandled(entries: readonly BoardReviewEntry[]): number {
  return entries.filter((entry) => isReviewEntryUnhandled(entry.state)).length
}

export type BoardReviewGroup = {
  id: ReviewGroupId
  entries: BoardReviewEntry[]
  unhandled: number
}

/** 严重 / 建议 / 坏味道, in that order; empty groups are left out. */
export function groupBoardReviewEntries(entries: readonly BoardReviewEntry[]): BoardReviewGroup[] {
  const order: ReviewGroupId[] = ['severe', 'advice', 'smell']
  return order.flatMap((id) => {
    const list = entries.filter((entry) => entry.entry.group === id)
    return list.length ? [{ id, entries: list, unhandled: countUnhandled(list) }] : []
  })
}

export function reviewEntryRef(entry: ReviewChecklistEntry): ReviewEntryRef {
  return { key: entry.key, fingerprint: entry.fingerprint }
}

// ---- Labels (fork-owned code keeps its own two languages, as the workspace statuses do) ----

type Lang = string | null | undefined
const zh = (language: Lang): boolean => Boolean(language?.toLowerCase().startsWith('zh'))

const GROUP_LABELS: Record<ReviewGroupId, { zh: string; en: string }> = {
  severe: { zh: '严重', en: 'Severe' },
  advice: { zh: '建议', en: 'Advice' },
  smell: { zh: '坏味道', en: 'Code smells' }
}

export function reviewGroupLabel(group: ReviewGroupId, language: Lang): string {
  return zh(language) ? GROUP_LABELS[group].zh : GROUP_LABELS[group].en
}

const STATE_LABELS: Record<BoardReviewEntryState, { zh: string; en: string }> = {
  open: { zh: '未处理', en: 'Open' },
  dispatched: { zh: '已派发', en: 'Dispatched' },
  'in-progress': { zh: '处理中', en: 'In progress' },
  handled: { zh: '已处理', en: 'Handled' },
  fixed: { zh: '复审已修', en: 'Fixed' },
  wontfix: { zh: '不处理', en: "Won't fix" }
}

export function reviewStateLabel(state: BoardReviewEntryState, language: Lang): string {
  return zh(language) ? STATE_LABELS[state].zh : STATE_LABELS[state].en
}

export function reviewLevelLabel(level: ReviewLevel, language: Lang): string {
  if (level === 'smell') {
    return zh(language) ? '坏味道' : 'Smell'
  }
  return level ?? '?'
}
