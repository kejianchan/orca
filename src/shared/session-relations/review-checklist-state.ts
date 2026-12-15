// One rule, shared by the Orchestration Board and `orca review-checklist list`, for the state of a checklist entry:
// the reviewer's mark in the revision first, then the owner's "won't fix", then what developers reported, then
// whether it was dispatched.
import type { ReviewChecklistEntry } from './review-checklist'
import type {
  ReviewEntryBoardRecord,
  ReviewEntryRef,
  ReviewItemProgress
} from './review-checklist-board'

/**
 * `open` nothing happened yet; `dispatched` sent to a bot or agent; `in-progress` a developer reported working on
 * it; `handled` reported done (until the reviewer re-reviews); `fixed` the reviewer confirmed it on re-review;
 * `wontfix` the owner decided not to fix it.
 */
export type ReviewEntryState =
  | 'open'
  | 'dispatched'
  | 'in-progress'
  | 'handled'
  | 'fixed'
  | 'wontfix'

const UNHANDLED: ReadonlySet<ReviewEntryState> = new Set(['open', 'dispatched', 'in-progress'])

export function isReviewEntryUnhandled(state: ReviewEntryState): boolean {
  return UNHANDLED.has(state)
}

/** The record an entry has: by its key, else (one dispatched before it had an id) by its fingerprint. */
export function findReviewEntryRecord(
  records: Readonly<Record<string, ReviewEntryBoardRecord>> | undefined,
  ref: ReviewEntryRef
): ReviewEntryBoardRecord | null {
  if (!records) {
    return null
  }
  return (
    records[ref.key] ??
    Object.values(records).find((record) => record.fingerprint === ref.fingerprint) ??
    null
  )
}

function newer(a: ReviewItemProgress, b: ReviewItemProgress): boolean {
  if (a.source !== b.source) {
    // A report made with the command outranks what an older item's comments said.
    return a.source === 'cli'
  }
  return a.source === 'cli' ? a.at > b.at : (a.itemNumber ?? 0) > (b.itemNumber ?? 0)
}

/** Per entry id, the newest report across the given progress lists. */
export function reviewProgressById(
  lists: readonly (readonly ReviewItemProgress[])[]
): Map<string, ReviewItemProgress> {
  const out = new Map<string, ReviewItemProgress>()
  for (const list of lists) {
    for (const progress of list) {
      const known = out.get(progress.id)
      if (!known || newer(progress, known)) {
        out.set(progress.id, progress)
      }
    }
  }
  return out
}

export function reviewEntryState(
  entry: Pick<ReviewChecklistEntry, 'mark'>,
  record: ReviewEntryBoardRecord | null,
  progress: ReviewItemProgress | null
): { state: ReviewEntryState; wontfixBy: 'reviewer' | 'board' | null } {
  if (entry.mark === 'fixed') {
    return { state: 'fixed', wontfixBy: null }
  }
  if (entry.mark === 'wontfix') {
    return { state: 'wontfix', wontfixBy: 'reviewer' }
  }
  if (record?.wontfix) {
    return { state: 'wontfix', wontfixBy: 'board' }
  }
  if (progress) {
    return { state: progress.state === 'done' ? 'handled' : 'in-progress', wontfixBy: null }
  }
  return { state: record && record.dispatches.length > 0 ? 'dispatched' : 'open', wontfixBy: null }
}

const STATE_LABELS: Record<ReviewEntryState, { zh: string; en: string }> = {
  open: { zh: '未处理', en: 'Open' },
  dispatched: { zh: '已派发', en: 'Dispatched' },
  'in-progress': { zh: '处理中', en: 'In progress' },
  handled: { zh: '已处理', en: 'Handled' },
  fixed: { zh: '复审已修', en: 'Fixed' },
  wontfix: { zh: '不处理', en: "Won't fix" }
}

export function reviewEntryStateLabel(state: ReviewEntryState, chinese: boolean): string {
  return chinese ? STATE_LABELS[state].zh : STATE_LABELS[state].en
}
