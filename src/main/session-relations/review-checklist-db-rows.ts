// review-checklists.sqlite: its tables, and how a row reads back.
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type {
  ReviewChecklistReviewer,
  ReviewItemProgress
} from '../../shared/session-relations/review-checklist-board'
import {
  REVIEW_GROUP_IDS,
  type ReviewCheckMark,
  type ReviewGroupId
} from '../../shared/session-relations/review-checklist'
import type { ReviewRevisionEntry } from '../../shared/session-relations/review-checklist-ids'

/** The version-1 tables as first shipped. Never edit: later changes are migrations below. */
export const REVIEW_CHECKLISTS_SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS review_checklists (
  id TEXT PRIMARY KEY,
  workspace_key TEXT NOT NULL,
  workspace_name TEXT NOT NULL,
  revision INTEGER NOT NULL,
  reviewed_at TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  reviewer_bot_id TEXT,
  reviewer_bot_name TEXT,
  reviewer_session_id TEXT,
  item TEXT,
  title TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  reviewed_ok_json TEXT NOT NULL,
  commits_json TEXT NOT NULL,
  path_aliases_json TEXT NOT NULL,
  source TEXT NOT NULL,
  source_path TEXT,
  UNIQUE (workspace_key, revision)
);
CREATE TABLE IF NOT EXISTS review_entry_snapshots (
  checklist_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  entry_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  mark TEXT NOT NULL,
  tag TEXT NOT NULL,
  grp TEXT NOT NULL,
  subgroup TEXT,
  title TEXT NOT NULL,
  location TEXT,
  body TEXT NOT NULL,
  carried INTEGER NOT NULL,
  PRIMARY KEY (checklist_id, entry_id)
);
CREATE TABLE IF NOT EXISTS review_dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_key TEXT NOT NULL,
  entry_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  at INTEGER NOT NULL,
  target_json TEXT NOT NULL,
  session_id TEXT,
  checklist TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_dispatches_entry ON review_dispatches (workspace_key, entry_key);
CREATE TABLE IF NOT EXISTS review_marks (
  workspace_key TEXT NOT NULL,
  entry_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (workspace_key, entry_key)
);
CREATE TABLE IF NOT EXISTS review_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_key TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  state TEXT NOT NULL,
  by_bot_id TEXT,
  by_bot_name TEXT,
  by_session_id TEXT,
  item_number INTEGER,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_review_progress_entry ON review_progress (workspace_key, entry_id);
CREATE TABLE IF NOT EXISTS review_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

/** Migration N+1 runs on a database whose `user_version` is N; the schema above is version 1. */
export const REVIEW_CHECKLISTS_MIGRATIONS: readonly string[] = [
  // 2: entries gain the repositories they belong to (JSON array) and where that came from.
  `ALTER TABLE review_entry_snapshots ADD COLUMN repos_json TEXT;
   ALTER TABLE review_entry_snapshots ADD COLUMN repos_source TEXT;`,
  // 3: dispatches name the board dispatch ledger entry they were sent as.
  `ALTER TABLE review_dispatches ADD COLUMN delivery_id TEXT;`
]

export const REVIEW_CHECKLISTS_SCHEMA_VERSION = 1 + REVIEW_CHECKLISTS_MIGRATIONS.length

/** A revision's header, as stored. */
export type ReviewRevisionRow = {
  id: string
  workspaceKey: string
  workspaceName: string
  revision: number
  reviewedAt: string
  createdAt: number
  reviewer: ReviewChecklistReviewer
  item: string | null
  title: string
  summary: string[]
  reviewedOk: string[]
  commits: Record<string, string>
  pathAliases: Record<string, string>
  source: 'cli' | 'import'
  sourcePath: string | null
}

export type StoredReviewEntry = ReviewRevisionEntry & { carried: boolean }

export const text = (row: SqliteRow, key: string): string => String(row[key] ?? '')
export const textOrNull = (row: SqliteRow, key: string): string | null =>
  row[key] === null || row[key] === undefined ? null : String(row[key])

export function parseJson(raw: unknown): unknown {
  try {
    return JSON.parse(String(raw))
  } catch {
    return null
  }
}

function stringList(raw: unknown): string[] {
  const value = parseJson(raw)
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function stringMap(raw: unknown): Record<string, string> {
  const value = parseJson(raw)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === 'string')
  )
}

export function revisionOf(row: SqliteRow): ReviewRevisionRow {
  return {
    id: text(row, 'id'),
    workspaceKey: text(row, 'workspace_key'),
    workspaceName: text(row, 'workspace_name'),
    revision: Number(row.revision),
    reviewedAt: text(row, 'reviewed_at'),
    createdAt: Number(row.created_at),
    reviewer: {
      botId: textOrNull(row, 'reviewer_bot_id'),
      botName: textOrNull(row, 'reviewer_bot_name'),
      sessionId: textOrNull(row, 'reviewer_session_id')
    },
    item: textOrNull(row, 'item'),
    title: text(row, 'title'),
    summary: stringList(row.summary_json),
    reviewedOk: stringList(row.reviewed_ok_json),
    commits: stringMap(row.commits_json),
    pathAliases: stringMap(row.path_aliases_json),
    source: row.source === 'import' ? 'import' : 'cli',
    sourcePath: textOrNull(row, 'source_path')
  }
}

function markOf(value: string): ReviewCheckMark {
  return value === 'fixed' || value === 'wontfix' ? value : 'open'
}

function groupOf(value: string): ReviewGroupId {
  return REVIEW_GROUP_IDS.find((id) => id === value) ?? 'advice'
}

export function entryOf(row: SqliteRow): StoredReviewEntry {
  return {
    repos: stringList(row.repos_json),
    reposSource:
      row.repos_source === 'explicit' || row.repos_source === 'derived' ? row.repos_source : null,
    id: text(row, 'entry_id'),
    fingerprint: text(row, 'fingerprint'),
    mark: markOf(text(row, 'mark')),
    tag: text(row, 'tag'),
    group: groupOf(text(row, 'grp')),
    subgroup: textOrNull(row, 'subgroup'),
    title: text(row, 'title'),
    location: textOrNull(row, 'location'),
    body: text(row, 'body'),
    carried: Number(row.carried) === 1
  }
}

export function progressOf(row: SqliteRow): ReviewItemProgress {
  return {
    id: text(row, 'entry_id'),
    state: row.state === 'done' ? 'done' : 'working',
    at: Number(row.at),
    source: 'cli',
    by: textOrNull(row, 'by_bot_name'),
    itemNumber: row.item_number === null ? null : Number(row.item_number),
    itemTitle: null,
    note: textOrNull(row, 'note')
  }
}
