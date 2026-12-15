// What the `reviewChecklist.*` RPC methods return, shared by the host and the CLI's printers.
import type { ReviewCheckMark, ReviewGroupId, ReviewLevel } from './review-checklist'
import type { ReviewReposSource } from './review-checklist-repo-mark'
import type { ReviewEntryState } from './review-checklist-state'

export type ReviewSubmitResult = {
  dryRun: boolean
  /** A same-day revision was replaced rather than a new one added. */
  replaced: boolean
  id: string
  workspaceKey: string
  workspaceName: string
  revision: number
  reviewedAt: string
  reviewerName: string | null
  total: number
  reused: string[]
  added: string[]
  /** Open in the previous revision, confirmed fixed by this one. */
  fixed: { id: string; title: string }[]
  /** Previous entries this review did not report and kept as they were. */
  carried: string[]
  /** Carried and still open: the reviewer should confirm them. */
  confirm: { id: string; title: string }[]
  dropped: string[]
}

export type ReviewImportOutcome = {
  sourcePath: string
  status: 'imported' | 'already-imported' | 'rejected'
  reason?: string
  result?: ReviewSubmitResult
}

export type ReviewImportResult = { dryRun: boolean; files: ReviewImportOutcome[] }

export type ReviewWorkspaceSummary = {
  /** The project the workspace belongs to (`review-checklist-projects.ts`). */
  project: { key: string; name: string }
  id: string
  workspaceKey: string
  workspaceName: string
  revision: number
  reviewedAt: string
  reviewerName: string | null
  /** Entries nobody has handled yet (open, dispatched or in progress). */
  open: number
  total: number
}

export type ReviewListEntry = {
  id: string
  mark: ReviewCheckMark
  state: ReviewEntryState
  stateLabel: string
  tag: string
  level: ReviewLevel
  group: ReviewGroupId
  title: string
  location: string | null
  repos: string[]
  reposSource: ReviewReposSource | null
  /** Who reported progress, else who it was dispatched to; null when neither. */
  handledBy: string | null
  note: string | null
}

export type ReviewListResult =
  | { scope: 'all'; workspaces: ReviewWorkspaceSummary[] }
  | { scope: 'workspace'; workspace: ReviewWorkspaceSummary; entries: ReviewListEntry[] }

export type ReviewShowResult = {
  id: string
  workspaceKey: string
  workspaceName: string
  revision: number
  reviewedAt: string
  reviewerName: string | null
  title: string
  commits: Record<string, string>
  entries: {
    id: string
    mark: ReviewCheckMark
    tag: string
    group: ReviewGroupId
    subgroup: string | null
    title: string
    location: string | null
    body: string
    repos: string[]
    reposSource: ReviewReposSource | null
    carried: boolean
  }[]
  /** Set for `--format md`. */
  markdown?: string
}

export type ReviewProgressResult = {
  workspaceKey: string
  ids: string[]
  state: 'working' | 'done'
}
