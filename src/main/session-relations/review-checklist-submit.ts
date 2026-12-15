// Writes to the review checklists: a reviewer's submit (also an import of an older Markdown file) merged with the
// workspace's previous revision, and what developers report as progress. The numbering rules live in
// `review-checklist-ids.ts`; this adds the revision bookkeeping around them.
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { parseReviewChecklist } from '../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistReviewer,
  ReviewProgressState
} from '../../shared/session-relations/review-checklist-board'
import {
  mergeReviewRevision,
  reviewIdNumber
} from '../../shared/session-relations/review-checklist-ids'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'
import type {
  ReviewImportOutcome,
  ReviewProgressResult,
  ReviewSubmitResult
} from '../../shared/session-relations/review-checklist-results'
import type { ReviewChecklistDb, ReviewRevisionRow } from './review-checklist-db'
import { checkReviewRepos } from './review-checklist-repo-check'
import {
  ReviewChecklistError,
  reviewDraftFromMarkdown,
  type ReviewDraft
} from './review-checklist-draft'

export type ReviewWriteContext = {
  workspaceKey: string
  reviewer: ReviewChecklistReviewer
  now: number
  dryRun: boolean
  dropMissing: boolean
  source: 'cli' | 'import'
  sourcePath: string | null
}

export function workspaceNameOfKey(key: string): string {
  return basename(key.includes('::') ? key.slice(key.indexOf('::') + 2) : key)
}

/**
 * Merges the draft with the workspace's previous revision and writes it. The previous revision is the newest one
 * dated on or before the draft's day; a second submit on one day replaces that day's revision (same number and id).
 */
export function writeReview(
  db: ReviewChecklistDb,
  draft: ReviewDraft,
  ctx: ReviewWriteContext
): ReviewSubmitResult {
  checkReviewRepos(draft.entries, draft.commits, ctx.source)
  const revisions = db.revisions(ctx.workspaceKey)
  const latest = revisions[0]
  if (latest && draft.reviewedAt < latest.reviewedAt) {
    throw new ReviewChecklistError(
      `这份审查的日期 ${draft.reviewedAt} 早于该工作区最新一版（第 ${latest.revision} 版，${latest.reviewedAt}）。改 reviewedAt，或不写它让它取今天。`
    )
  }
  const sameDay = revisions.find((row) => row.reviewedAt === draft.reviewedAt)
  if (sameDay && ctx.source === 'import') {
    throw new ReviewChecklistError(
      `该工作区在 ${draft.reviewedAt} 已有第 ${sameDay.revision} 版，导入会覆盖它，已跳过。`
    )
  }
  const previousRow = revisions.find((row) => row.reviewedAt <= draft.reviewedAt)
  const previous = previousRow ? db.entries(previousRow.id) : []
  // An id a review names itself must not be handed out again to an entry without one.
  const named = draft.entries.flatMap((entry) => (entry.id ? [reviewIdNumber(entry.id)] : []))
  const highest = Math.max(db.highestIdNumber(ctx.workspaceKey), ...named)
  const merged = mergeReviewRevision(draft.entries, previous, highest, ctx.dropMissing)
  const seen = new Set<string>()
  for (const entry of merged.entries) {
    if (seen.has(entry.id)) {
      throw new ReviewChecklistError(`编号 ${entry.id} 在这一版里出现了两次，请去掉重复的条目。`)
    }
    seen.add(entry.id)
  }
  const row: ReviewRevisionRow = {
    id: sameDay?.id ?? `rc_${randomUUID()}`,
    workspaceKey: ctx.workspaceKey,
    workspaceName: draft.workspaceName,
    revision: sameDay?.revision ?? (latest?.revision ?? 0) + 1,
    reviewedAt: draft.reviewedAt,
    createdAt: ctx.now,
    reviewer: ctx.reviewer,
    item: draft.item,
    title: draft.title,
    summary: draft.summary,
    reviewedOk: draft.notes,
    commits: draft.commits,
    pathAliases: draft.pathAliases,
    source: ctx.source,
    sourcePath: ctx.sourcePath
  }
  if (!ctx.dryRun) {
    db.writeRevision(row, merged.entries)
  }
  const before = new Map(previous.map((entry) => [entry.id, entry]))
  const titleOf = (id: string): string =>
    merged.entries.find((entry) => entry.id === id)?.title ?? before.get(id)?.title ?? ''
  return {
    dryRun: ctx.dryRun,
    replaced: sameDay !== undefined,
    id: row.id,
    workspaceKey: row.workspaceKey,
    workspaceName: row.workspaceName,
    revision: row.revision,
    reviewedAt: row.reviewedAt,
    reviewerName: row.reviewer.botName,
    total: merged.entries.length,
    reused: merged.reused,
    added: merged.added,
    fixed: merged.entries
      .filter((entry) => !entry.carried && entry.mark === 'fixed')
      .filter((entry) => before.get(entry.id)?.mark === 'open')
      .map((entry) => ({ id: entry.id, title: entry.title })),
    carried: merged.carried.map((entry) => entry.id),
    confirm: merged.carried
      .filter((entry) => entry.mark === 'open')
      .map((entry) => ({ id: entry.id, title: titleOf(entry.id) })),
    dropped: merged.dropped
  }
}

export type ReviewImportFile = {
  text: string
  /** `~` form where under the home directory. */
  sourcePath: string
  workspaceKey: string | null
  reviewer: ReviewChecklistReviewer
}

/** Imports older Markdown checklists in date order; one refused file does not stop the others. */
export function importReviewFiles(
  db: ReviewChecklistDb,
  files: readonly ReviewImportFile[],
  options: { dryRun: boolean; now: number }
): ReviewImportOutcome[] {
  const imported = db.importedSourcePaths()
  const dateOf = (file: ReviewImportFile): string =>
    parseReviewChecklist(file.text, file.sourcePath).reviewedAt ?? ''
  const ordered = [...files].sort((a, b) => dateOf(a).localeCompare(dateOf(b)))
  return ordered.map((file): ReviewImportOutcome => {
    if (imported.has(file.sourcePath)) {
      return { sourcePath: file.sourcePath, status: 'already-imported' }
    }
    try {
      const { draft, workspaceKey: named } = reviewDraftFromMarkdown(file.text, file.sourcePath)
      const workspaceKey = normalizeSessionRelationWorkspaceId(named) ?? file.workspaceKey
      if (!workspaceKey) {
        throw new ReviewChecklistError(
          `文件里没有 workspace，按文件名「${draft.workspaceName}」也没找到唯一对应的 Orca 工作区，请加 --workspace <选择器>。`
        )
      }
      const result = writeReview(db, draft, {
        workspaceKey,
        reviewer: file.reviewer,
        now: options.now,
        dryRun: options.dryRun,
        // The file is what the reviewer wrote that day, carried entries included.
        dropMissing: true,
        source: 'import',
        sourcePath: file.sourcePath
      })
      imported.add(file.sourcePath)
      return { sourcePath: file.sourcePath, status: 'imported', result }
    } catch (error) {
      if (!(error instanceof ReviewChecklistError)) {
        throw error
      }
      return { sourcePath: file.sourcePath, status: 'rejected', reason: error.message }
    }
  })
}

export function reportReviewProgress(
  db: ReviewChecklistDb,
  request: {
    workspaceKey: string
    ids: readonly string[]
    state: ReviewProgressState
    by: ReviewChecklistReviewer
    itemNumber: number | null
    note: string | null
    now: number
  }
): ReviewProgressResult {
  const ids = [...new Set(request.ids.map((id) => id.trim()))]
  const known = db.knownEntryIds(request.workspaceKey)
  if (known.size === 0) {
    throw new ReviewChecklistError(
      '这个工作区还没有审查清单。先用 `orca review-checklist list` 看有哪些工作区有清单，再用 --workspace 指定。'
    )
  }
  const unknown = ids.filter((id) => !known.has(id))
  if (unknown.length > 0) {
    throw new ReviewChecklistError(
      `这些编号在该工作区的审查清单里没有：${unknown.join('、')}。一条都没记录；请核对编号（形如 R-0012）和 --workspace。`
    )
  }
  db.recordProgress(request.workspaceKey, ids, {
    at: request.now,
    state: request.state,
    by: request.by,
    itemNumber: request.itemNumber,
    note: request.note
  })
  return { workspaceKey: request.workspaceKey, ids, state: request.state }
}
