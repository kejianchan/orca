// The review view's grouping and selection rules: repositories, the workspaces with entries in them, counts, and the
// cross-workspace selection that marking and dispatch read. Pure functions; the components hold no rules.
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'
import { REVIEW_UNKNOWN_REPO } from '../../../../shared/session-relations/review-checklist-repos'
import {
  reviewProjectOf,
  type ReviewProject,
  type ReviewProjectSources
} from '../../../../shared/session-relations/review-checklist-projects'
import {
  isReviewEntryUnhandled,
  type BoardReviewEntry
} from './orchestration-board-review-checklist'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'

/** One workspace's newest checklist revision with its entries' states. */
export type ReviewViewWorkspace = {
  /** The board key (`worktree:<id>` / `folder:<id>`). */
  key: string
  /** The relation-record form the checklist file names. */
  recordKey: string
  info: BoardWorkspaceInfo
  file: ReviewChecklistFile
  entries: BoardReviewEntry[]
  unhandled: number
}

/** One workspace's entries that fall under a repository. */
export type ReviewRepoWorkspace = {
  /** The workspace's board key, so the selection helpers read this like a workspace. */
  key: string
  workspace: ReviewViewWorkspace
  entries: BoardReviewEntry[]
  unhandled: number
  /** Entry key → the other repositories the same entry is also listed under. */
  alsoIn: ReadonlyMap<string, readonly string[]>
}

export type ReviewViewRepo = {
  /** The repository name; `REVIEW_UNKNOWN_REPO` for entries that name none. */
  repo: string
  workspaces: ReviewRepoWorkspace[]
  /** Counts an entry once per repository it is listed under; the global total comes from the workspaces. */
  unhandled: number
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' })
}

export function reviewRepoLabel(repo: string, language: string): string {
  if (repo !== REVIEW_UNKNOWN_REPO) {
    return repo
  }
  return language.toLowerCase().startsWith('zh') ? '未识别仓库' : 'Unidentified repository'
}

/** One section's key: a workspace listed under one repository. */
export function reviewRepoSectionKey(repo: string, workspaceKey: string): string {
  return `${repo}\u0000${workspaceKey}`
}

/**
 * Repositories by name with the unidentified one last; each one's workspaces by name. An entry that names
 * several repositories is listed under each of them.
 */
export function groupReviewByRepo(workspaces: readonly ReviewViewWorkspace[]): ReviewViewRepo[] {
  const byRepo = new Map<string, ReviewViewRepo>()
  for (const workspace of workspaces) {
    const perRepo = new Map<string, BoardReviewEntry[]>()
    const reposOf = new Map<string, string[]>()
    for (const item of workspace.entries) {
      const repos = item.entry.repos.length ? item.entry.repos : [REVIEW_UNKNOWN_REPO]
      reposOf.set(item.entry.key, repos)
      for (const repo of repos) {
        const list = perRepo.get(repo) ?? []
        list.push(item)
        perRepo.set(repo, list)
      }
    }
    for (const [repo, entries] of perRepo) {
      const alsoIn = new Map<string, string[]>()
      for (const item of entries) {
        const others = (reposOf.get(item.entry.key) ?? []).filter((name) => name !== repo)
        if (others.length > 0) {
          alsoIn.set(item.entry.key, others)
        }
      }
      const unhandled = entries.filter((item) => isReviewEntryUnhandled(item.state)).length
      const group = byRepo.get(repo) ?? { repo, workspaces: [], unhandled: 0 }
      group.workspaces.push({ key: workspace.key, workspace, entries, unhandled, alsoIn })
      group.unhandled += unhandled
      byRepo.set(repo, group)
    }
  }
  const groups = [...byRepo.values()]
  for (const group of groups) {
    group.workspaces.sort((a, b) => byName(a.workspace.info.name, b.workspace.info.name))
  }
  return groups.sort((a, b) => {
    const aLast = a.repo === REVIEW_UNKNOWN_REPO
    const bLast = b.repo === REVIEW_UNKNOWN_REPO
    return aLast === bLast ? byName(a.repo, b.repo) : aLast ? 1 : -1
  })
}

/** The workspace keys (relation-record form) that belong to one project, for the default bot's dispatch history. */
export function projectRecordKeys(
  project: ReviewProject,
  recordKeys: readonly string[],
  sources: ReviewProjectSources
): string[] {
  return recordKeys.filter((key) => reviewProjectOf(key, sources).key === project.key)
}

// ---- Entries shown and picked ----

/** The reviewer's [x] and [~] are final; every other entry can be picked to mark or unmark won't fix. */
export function isReviewEntrySelectable(item: BoardReviewEntry): boolean {
  return item.state !== 'fixed' && item.wontfixBy !== 'reviewer'
}

/** Only entries nobody was sent yet go out again through the view. */
export function isReviewEntryDispatchable(item: BoardReviewEntry): boolean {
  return item.state === 'open'
}

export type ReviewViewFilter = { showSettled: boolean; query: string }

function entryMatches(item: BoardReviewEntry, needle: string): boolean {
  const { entry } = item
  return [entry.id, entry.title, entry.location, entry.tag, entry.body].some((field) =>
    field?.toLowerCase().includes(needle)
  )
}

export function visibleReviewEntries(
  workspace: Pick<ReviewViewWorkspace, 'entries'>,
  filter: ReviewViewFilter
): BoardReviewEntry[] {
  const needle = filter.query.trim().toLowerCase()
  return workspace.entries.filter(
    (item) =>
      (filter.showSettled || isReviewEntryUnhandled(item.state)) &&
      (!needle || entryMatches(item, needle))
  )
}

/** One picked entry's selection id; a workspace's entry keys alone would collide across workspaces. */
export function reviewSelectionId(workspaceKey: string, entryKey: string): string {
  return `${workspaceKey}\u0000${entryKey}`
}

/** What a row checkbox toggles: the unhandled, pickable entries among the ones the filter shows. */
export function reviewCheckableIds(
  workspace: Pick<ReviewViewWorkspace, 'key' | 'entries'>,
  filter: ReviewViewFilter
): string[] {
  return visibleReviewEntries(workspace, filter)
    .filter((item) => isReviewEntryUnhandled(item.state) && isReviewEntrySelectable(item))
    .map((item) => reviewSelectionId(workspace.key, item.entry.key))
}

export type ReviewPick = {
  workspace: ReviewViewWorkspace
  /** Everything picked in it. */
  picked: BoardReviewEntry[]
  /** The picked entries a dispatch can send. */
  chosen: BoardReviewEntry[]
}

/** The workspaces with something picked; picks of entries that went away or turned final are ignored. */
export function collectReviewPicks(
  workspaces: readonly ReviewViewWorkspace[],
  selected: ReadonlySet<string>
): ReviewPick[] {
  if (selected.size === 0) {
    return []
  }
  return workspaces.flatMap((workspace) => {
    const picked = workspace.entries.filter(
      (item) =>
        isReviewEntrySelectable(item) &&
        selected.has(reviewSelectionId(workspace.key, item.entry.key))
    )
    return picked.length
      ? [{ workspace, picked, chosen: picked.filter(isReviewEntryDispatchable) }]
      : []
  })
}

/** Checkbox state of a row over its checkable ids. */
export function reviewCheckState(
  ids: readonly string[],
  selected: ReadonlySet<string>
): boolean | 'indeterminate' {
  const count = ids.filter((id) => selected.has(id)).length
  return count === 0 ? false : count === ids.length ? true : 'indeterminate'
}
