// Reads of the review checklists for the Orchestration Board (`ReviewChecklistFile` revisions with the board's
// records) and for the `orca review-checklist` commands (list, show).
import { homedir } from 'node:os'
import {
  extractReviewLocations,
  reviewLevelOfTag,
  type ReviewChecklist
} from '../../shared/session-relations/review-checklist'
import type {
  ReviewBoardState,
  ReviewChecklistFile,
  ReviewChecklistsResult
} from '../../shared/session-relations/review-checklist-board'
import {
  renderReviewChecklist,
  type ReviewChecklistDocument
} from '../../shared/session-relations/review-checklist-render'
import type {
  ReviewListEntry,
  ReviewListResult,
  ReviewShowResult,
  ReviewWorkspaceSummary
} from '../../shared/session-relations/review-checklist-results'
import {
  findReviewEntryRecord,
  isReviewEntryUnhandled,
  reviewEntryState,
  reviewEntryStateLabel,
  reviewProgressById
} from '../../shared/session-relations/review-checklist-state'
import {
  REVIEW_UNREGISTERED_PROJECT,
  type ReviewProject
} from '../../shared/session-relations/review-checklist-projects'
import type { ReviewChecklistDb, ReviewRevisionRow } from './review-checklist-db'
import { backfillDerivedRepos, type ReviewWorkspaceDirs } from './review-checklist-repo-derive'
import { ReviewChecklistError } from './review-checklist-draft'
import { findUnimportedReviewFiles, type ReviewLinkedItemsReader } from './review-checklist-scan'
import { linkedItemProgress, reviewRevisionDelta } from './review-checklist-read-support'

const BOARD_REVISIONS_PER_WORKSPACE = 20

function checklistOf(db: ReviewChecklistDb, row: ReviewRevisionRow): ReviewChecklist {
  const aliases = Object.entries(row.pathAliases).map(([alias, expansion]) => ({
    alias,
    expansion
  }))
  return {
    format: 'v1',
    workspace: row.workspaceKey,
    workspaceName: row.workspaceName,
    reviewedAt: row.reviewedAt,
    commits: row.commits,
    title: row.title,
    aliases,
    entries: db.entries(row.id).map((entry) => ({
      id: entry.id,
      key: entry.id,
      fingerprint: entry.fingerprint,
      mark: entry.mark,
      tag: entry.tag,
      level: reviewLevelOfTag(entry.tag),
      group: entry.group,
      subgroup: entry.subgroup,
      title: entry.title,
      location: entry.location,
      locations: extractReviewLocations(`${entry.location ?? ''}\n${entry.body}`, aliases),
      body: entry.body,
      repos: entry.repos,
      reposSource: entry.reposSource
    }))
  }
}

export async function readReviewBoard(
  db: ReviewChecklistDb,
  readLinkedItems: ReviewLinkedItemsReader | null,
  botsRoot?: string,
  dirOf: ReviewWorkspaceDirs | null = null
): Promise<ReviewChecklistsResult> {
  const rows = db.recentRevisions(BOARD_REVISIONS_PER_WORKSPACE)
  await backfillDerivedRepos(db, rows, dirOf)
  const fromItems = await linkedItemProgress(rows, readLinkedItems)
  const files: ReviewChecklistFile[] = rows.map((row) => {
    const checklist = checklistOf(db, row)
    // Rows are newest first per workspace; the oldest one in the window looks its predecessor up.
    const previous =
      row.revision === 1
        ? null
        : (rows.find((r) => r.workspaceKey === row.workspaceKey && r.revision < row.revision) ??
          db.revisions(row.workspaceKey).find((r) => r.revision < row.revision) ??
          null)
    const ids = new Set(checklist.entries.map((entry) => entry.id))
    const merged = reviewProgressById([db.progress(row.workspaceKey), fromItems.get(row.id) ?? []])
    return {
      id: row.id,
      workspaceKey: row.workspaceKey,
      revision: row.revision,
      createdAt: row.createdAt,
      reviewer: row.reviewer,
      source: row.source,
      sourcePath: row.sourcePath,
      checklist,
      delta: previous ? reviewRevisionDelta(db.entries(previous.id), checklist.entries) : null,
      carried: db
        .entries(row.id)
        .filter((entry) => entry.carried)
        .map((entry) => entry.id),
      progress: [...merged.values()].filter((progress) => ids.has(progress.id))
    }
  })
  return {
    files,
    state: db.boardState(),
    unimported: await findUnimportedReviewFiles(db.importedSourcePaths(), botsRoot),
    homeDir: homedir()
  }
}

function summaryOf(
  row: ReviewRevisionRow,
  entries: readonly { open: boolean }[],
  project: ReviewProject
): ReviewWorkspaceSummary {
  return {
    project,
    id: row.id,
    workspaceKey: row.workspaceKey,
    workspaceName: row.workspaceName,
    revision: row.revision,
    reviewedAt: row.reviewedAt,
    reviewerName: row.reviewer.botName,
    open: entries.filter((entry) => entry.open).length,
    total: entries.length
  }
}

async function listedEntries(
  db: ReviewChecklistDb,
  row: ReviewRevisionRow,
  board: ReviewBoardState,
  readLinkedItems: ReviewLinkedItemsReader | null
): Promise<(ReviewListEntry & { open: boolean })[]> {
  const importedRows = db.revisions(row.workspaceKey)
  const fromItems = await linkedItemProgress(importedRows, readLinkedItems)
  const progress = reviewProgressById([db.progress(row.workspaceKey), ...fromItems.values()])
  return db.entries(row.id).map((entry) => {
    const record = findReviewEntryRecord(board[row.workspaceKey], {
      key: entry.id,
      fingerprint: entry.fingerprint
    })
    const reported = progress.get(entry.id) ?? null
    const { state } = reviewEntryState(entry, record, reported)
    const dispatched = record?.dispatches.at(-1)?.target
    const dispatchedTo = dispatched
      ? dispatched.kind === 'bot'
        ? dispatched.botName
        : dispatched.agent
      : null
    return {
      id: entry.id,
      mark: entry.mark,
      state,
      stateLabel: reviewEntryStateLabel(state, true),
      tag: entry.tag,
      level: reviewLevelOfTag(entry.tag),
      group: entry.group,
      title: entry.title,
      location: entry.location,
      repos: entry.repos,
      reposSource: entry.reposSource,
      handledBy: reported ? reported.by : dispatchedTo,
      note: reported?.note ?? null,
      open: isReviewEntryUnhandled(state)
    }
  })
}

export async function listReviews(
  db: ReviewChecklistDb,
  request: {
    workspaceKey: string | null
    openOnly: boolean
    /** A project name; only its workspaces are listed. */
    project: string | null
    projectOf: (workspaceKey: string) => ReviewProject
    dirOf?: ReviewWorkspaceDirs | null
  },
  readLinkedItems: ReviewLinkedItemsReader | null
): Promise<ReviewListResult> {
  const board = db.boardState()
  const wantedProject = request.project?.trim().toLowerCase() || null
  const latest = request.workspaceKey
    ? db.revisions(request.workspaceKey).slice(0, 1)
    : db.recentRevisions(1)
  await backfillDerivedRepos(db, latest, request.dirOf ?? null)
  if (request.workspaceKey) {
    const row = latest[0]
    if (!row) {
      throw new ReviewChecklistError(
        '这个工作区还没有审查清单。不带 --workspace 跑一次 `orca review-checklist list` 可以看有清单的工作区。'
      )
    }
    const project = request.projectOf(row.workspaceKey)
    if (wantedProject && project.name.toLowerCase() !== wantedProject) {
      throw new ReviewChecklistError(
        `这个工作区属于项目「${project.name}」，不是「${request.project}」。`
      )
    }
    const entries = await listedEntries(db, row, board, readLinkedItems)
    return {
      scope: 'workspace',
      workspace: summaryOf(row, entries, project),
      entries: entries
        .filter((entry) => !request.openOnly || entry.open)
        .map(({ open: _open, ...entry }) => entry)
    }
  }
  const workspaces: ReviewWorkspaceSummary[] = []
  for (const row of latest) {
    const project = request.projectOf(row.workspaceKey)
    if (wantedProject && project.name.toLowerCase() !== wantedProject) {
      continue
    }
    workspaces.push(summaryOf(row, await listedEntries(db, row, board, readLinkedItems), project))
  }
  // Grouped by project (unregistered last), then by workspace name.
  const unregistered = (w: ReviewWorkspaceSummary): number =>
    w.project.key === REVIEW_UNREGISTERED_PROJECT.key ? 1 : 0
  workspaces.sort(
    (a, b) =>
      unregistered(a) - unregistered(b) ||
      a.project.name.localeCompare(b.project.name) ||
      a.workspaceName.localeCompare(b.workspaceName)
  )
  return {
    scope: 'all',
    workspaces: workspaces.filter((workspace) => !request.openOnly || workspace.open > 0)
  }
}

export async function showReview(
  db: ReviewChecklistDb,
  request: {
    workspaceKey: string
    revision: number | null
    format: 'md' | 'json'
    dirOf?: ReviewWorkspaceDirs | null
  }
): Promise<ReviewShowResult> {
  const revisions = db.revisions(request.workspaceKey)
  if (revisions.length === 0) {
    throw new ReviewChecklistError(
      '这个工作区还没有审查清单。不带 --workspace 跑 `orca review-checklist list` 可以看有清单的工作区。'
    )
  }
  const row =
    request.revision === null
      ? revisions[0]
      : revisions.find((candidate) => candidate.revision === request.revision)
  if (!row) {
    throw new ReviewChecklistError(
      `没有第 ${request.revision} 版。该工作区现有第 ${revisions
        .map((r) => r.revision)
        .toReversed()
        .join('、')} 版。`
    )
  }
  await backfillDerivedRepos(db, [row], request.dirOf ?? null)
  const entries = db.entries(row.id)
  const document: ReviewChecklistDocument = {
    workspace: row.workspaceKey,
    workspaceName: row.workspaceName,
    reviewedAt: row.reviewedAt,
    commits: row.commits,
    aliases: row.pathAliases,
    item: row.item,
    title: row.title,
    summary: row.summary,
    notes: row.reviewedOk,
    entries,
    reviewerName: row.reviewer.botName
  }
  return {
    id: row.id,
    workspaceKey: row.workspaceKey,
    workspaceName: row.workspaceName,
    revision: row.revision,
    reviewedAt: row.reviewedAt,
    reviewerName: row.reviewer.botName,
    title: row.title,
    commits: row.commits,
    entries: entries.map((entry) => ({
      id: entry.id,
      mark: entry.mark,
      tag: entry.tag,
      group: entry.group,
      subgroup: entry.subgroup,
      title: entry.title,
      location: entry.location,
      body: entry.body,
      repos: entry.repos,
      reposSource: entry.reposSource,
      carried: entry.carried
    })),
    ...(request.format === 'md' ? { markdown: renderReviewChecklist(document) } : {})
  }
}
