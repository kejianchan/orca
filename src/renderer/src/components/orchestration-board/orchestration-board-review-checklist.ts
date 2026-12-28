// How the Orchestration Board reads reviewer checklists: which workspace each revision belongs to, the three groups
// it shows, and the labels. The state of an entry comes from the shared rule (`review-checklist-state.ts`), which
// `orca review-checklist list` uses too. Pure functions; the provider and components hold no rules.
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
import {
  findReviewEntryRecord,
  isReviewEntryUnhandled,
  reviewEntryState,
  reviewEntryStateLabel,
  type ReviewEntryState
} from '../../../../shared/session-relations/review-checklist-state'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'
import { boardWorkspaceKey } from './orchestration-board-workspace'

export {
  isReviewEntryUnhandled,
  reviewProgressById
} from '../../../../shared/session-relations/review-checklist-state'
export type BoardReviewEntryState = ReviewEntryState

export type BoardReviewEntry = {
  entry: ReviewChecklistEntry
  state: BoardReviewEntryState
  record: ReviewEntryBoardRecord | null
  progress: ReviewItemProgress | null
  /** Where a won't-fix came from: the reviewer's own mark cannot be undone on the board. */
  wontfixBy: 'reviewer' | 'board' | null
}

/** The board workspace key of each revision, newest revision first; a revision of an unknown workspace is left out. */
export function attachReviewChecklists(
  files: readonly ReviewChecklistFile[]
): Map<string, ReviewChecklistFile[]> {
  const out = new Map<string, ReviewChecklistFile[]>()
  for (const file of files) {
    const key = boardWorkspaceKey(file.workspaceKey)
    if (key) {
      out.set(key, [...(out.get(key) ?? []), file])
    }
  }
  for (const list of out.values()) {
    list.sort((a, b) => b.revision - a.revision || b.createdAt - a.createdAt)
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

export function buildBoardReviewEntries(
  file: ReviewChecklistFile,
  records: Readonly<Record<string, ReviewEntryBoardRecord>> | undefined,
  progressById: ReadonlyMap<string, ReviewItemProgress>
): BoardReviewEntry[] {
  return file.checklist.entries.map((entry) => {
    const record = findReviewEntryRecord(records, entry)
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

export function reviewStateLabel(state: BoardReviewEntryState, language: Lang): string {
  return reviewEntryStateLabel(state, zh(language))
}

export function reviewLevelLabel(level: ReviewLevel, language: Lang): string {
  if (level === 'smell') {
    return zh(language) ? '坏味道' : 'Smell'
  }
  return level ?? '?'
}
