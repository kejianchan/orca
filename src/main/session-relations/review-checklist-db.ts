// review-checklists.sqlite, in the profile folder beside bot-items.sqlite: every review of a workspace is an
// immutable revision with its entries, and per entry id the board's dispatches, the owner's "won't fix" and the
// progress developers report. The main process (desktop or `orca serve`) is its one writer.
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type {
  ReviewBoardState,
  ReviewChecklistReviewer,
  ReviewDispatchRecord,
  ReviewEntryRef,
  ReviewItemProgress,
  ReviewProgressState
} from '../../shared/session-relations/review-checklist-board'
import {
  adoptFingerprintKeys,
  deleteWontfix,
  insertDispatch,
  insertProgress,
  insertWontfix,
  readBoardState,
  readProgress
} from './review-checklist-board-records'
import {
  REVIEW_CHECKLISTS_MIGRATIONS,
  REVIEW_CHECKLISTS_SCHEMA_V1,
  entryOf,
  revisionOf,
  type ReviewRevisionRow,
  type StoredReviewEntry
} from './review-checklist-db-rows'
import { REVIEW_CHECKLIST_STATE_FILE, parseReviewBoardState } from './review-checklist-store'

export type { ReviewRevisionRow, StoredReviewEntry } from './review-checklist-db-rows'

export const REVIEW_CHECKLISTS_DB_FILE = 'review-checklists.sqlite'
const LEGACY_STATE_MIGRATED = 'legacy-board-state-migrated'

/** Runs the migrations the file has not seen, each in a transaction with its version bump. */
function migrate(db: SyncDatabase): void {
  const current = Math.max(1, Number(db.pragma('user_version', { simple: true })))
  for (let version = current; version <= REVIEW_CHECKLISTS_MIGRATIONS.length; version += 1) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(REVIEW_CHECKLISTS_MIGRATIONS[version - 1])
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

export class ReviewChecklistDb {
  private constructor(private readonly db: SyncDatabase) {}

  /**
   * Opens (and creates) the database. On first open the board's older JSON records in `legacyStateDir` move in,
   * and that file is renamed `.migrated`.
   */
  static open(path: string, legacyStateDir: string | null = null): ReviewChecklistDb {
    const db = new SyncDatabase(path)
    if (path !== ':memory:') {
      db.pragma('journal_mode = WAL')
    }
    db.pragma('busy_timeout = 5000')
    db.exec(REVIEW_CHECKLISTS_SCHEMA_V1)
    migrate(db)
    if (path !== ':memory:') {
      hardenSqliteDatabaseFiles(path)
    }
    const store = new ReviewChecklistDb(db)
    if (legacyStateDir) {
      store.migrateLegacyBoardState(legacyStateDir)
    }
    return store
  }

  close(): void {
    this.db.close()
  }

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private meta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM review_meta WHERE key = ?').get(key)
    return row ? String(row.value) : null
  }

  private setMeta(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO review_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  /** Moves the board's older JSON records (dispatches, "won't fix") in, once; keys stay as they were. */
  private migrateLegacyBoardState(dir: string): void {
    if (this.meta(LEGACY_STATE_MIGRATED)) {
      return
    }
    const file = join(dir, REVIEW_CHECKLIST_STATE_FILE)
    const state = existsSync(file) ? parseReviewBoardState(readFileSync(file, 'utf8')) : null
    this.transaction(() => {
      for (const [workspaceKey, entries] of Object.entries(state ?? {})) {
        for (const [key, record] of Object.entries(entries)) {
          const ref = { key, fingerprint: record.fingerprint }
          for (const dispatch of record.dispatches) {
            insertDispatch(this.db, workspaceKey, ref, dispatch)
          }
          if (record.wontfix) {
            insertWontfix(this.db, workspaceKey, ref, record.wontfix.at)
          }
        }
      }
      this.setMeta(LEGACY_STATE_MIGRATED, String(Date.now()))
    })
    if (state) {
      try {
        renameSync(file, `${file}.migrated`)
      } catch (error) {
        console.warn('[review-checklist] could not rename the migrated board state file:', error)
      }
    }
  }

  // ---- revisions ----

  revisions(workspaceKey: string): ReviewRevisionRow[] {
    return this.db
      .prepare('SELECT * FROM review_checklists WHERE workspace_key = ? ORDER BY revision DESC')
      .all(workspaceKey)
      .map(revisionOf)
  }

  /** Every workspace's newest revisions, at most `perWorkspace` each, newest first. */
  recentRevisions(perWorkspace: number): ReviewRevisionRow[] {
    return this.db
      .prepare(
        `SELECT * FROM (
          SELECT *, ROW_NUMBER() OVER (PARTITION BY workspace_key ORDER BY revision DESC) AS rank
          FROM review_checklists
        ) WHERE rank <= ? ORDER BY workspace_key, revision DESC`
      )
      .all(perWorkspace)
      .map(revisionOf)
  }

  revisionById(id: string): ReviewRevisionRow | null {
    const row = this.db.prepare('SELECT * FROM review_checklists WHERE id = ?').get(id)
    return row ? revisionOf(row) : null
  }

  entries(checklistId: string): StoredReviewEntry[] {
    return this.db
      .prepare('SELECT * FROM review_entry_snapshots WHERE checklist_id = ? ORDER BY position')
      .all(checklistId)
      .map(entryOf)
  }

  /** The highest id number any revision of the workspace used. */
  highestIdNumber(workspaceKey: string): number {
    const row = this.db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(s.entry_id, 3) AS INTEGER)) AS highest
         FROM review_entry_snapshots s JOIN review_checklists c ON c.id = s.checklist_id
         WHERE c.workspace_key = ?`
      )
      .get(workspaceKey)
    return Number(row?.highest ?? 0) || 0
  }

  /** Every entry id the workspace's revisions ever named. */
  knownEntryIds(workspaceKey: string): Set<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT s.entry_id AS id FROM review_entry_snapshots s
         JOIN review_checklists c ON c.id = s.checklist_id WHERE c.workspace_key = ?`
      )
      .all(workspaceKey)
    return new Set(rows.map((row) => String(row.id)))
  }

  /** Writes a revision with its entries; a revision of the same id is replaced (a same-day re-run). */
  writeRevision(row: ReviewRevisionRow, entries: readonly StoredReviewEntry[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM review_entry_snapshots WHERE checklist_id = ?').run(row.id)
      this.db.prepare('DELETE FROM review_checklists WHERE id = ?').run(row.id)
      this.db
        .prepare(
          `INSERT INTO review_checklists (id, workspace_key, workspace_name, revision, reviewed_at, created_at,
            reviewer_bot_id, reviewer_bot_name, reviewer_session_id, item, title, summary_json, reviewed_ok_json,
            commits_json, path_aliases_json, source, source_path)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          row.id,
          row.workspaceKey,
          row.workspaceName,
          row.revision,
          row.reviewedAt,
          row.createdAt,
          row.reviewer.botId,
          row.reviewer.botName,
          row.reviewer.sessionId,
          row.item,
          row.title,
          JSON.stringify(row.summary),
          JSON.stringify(row.reviewedOk),
          JSON.stringify(row.commits),
          JSON.stringify(row.pathAliases),
          row.source,
          row.sourcePath
        )
      const insert = this.db.prepare(
        `INSERT INTO review_entry_snapshots (checklist_id, position, entry_id, fingerprint, mark, tag, grp, subgroup,
          title, location, body, carried, repos_json, repos_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      entries.forEach((entry, position) => {
        insert.run(
          row.id,
          position,
          entry.id,
          entry.fingerprint,
          entry.mark,
          entry.tag,
          entry.group,
          entry.subgroup,
          entry.title,
          entry.location,
          entry.body,
          entry.carried ? 1 : 0,
          entry.repos.length ? JSON.stringify(entry.repos) : null,
          entry.repos.length ? entry.reposSource : null
        )
      })
    })
  }

  /** Files worked-out repositories under an entry that had none written; never touches an explicit one. */
  setDerivedRepos(checklistId: string, entryId: string, repos: readonly string[]): void {
    this.db
      .prepare(
        `UPDATE review_entry_snapshots SET repos_json = ?, repos_source = 'derived'
         WHERE checklist_id = ? AND entry_id = ? AND repos_source IS NOT 'explicit'`
      )
      .run(JSON.stringify(repos), checklistId, entryId)
  }

  /** Source paths already imported, in the form they were stored. */
  importedSourcePaths(): Set<string> {
    const rows = this.db
      .prepare('SELECT DISTINCT source_path FROM review_checklists WHERE source_path IS NOT NULL')
      .all()
    return new Set(rows.map((row) => String(row.source_path)))
  }

  // ---- board records ----

  recordDispatch(
    workspaceKey: string,
    refs: readonly ReviewEntryRef[],
    dispatch: ReviewDispatchRecord
  ): void {
    this.transaction(() => {
      for (const ref of refs) {
        adoptFingerprintKeys(this.db, workspaceKey, ref)
        insertDispatch(this.db, workspaceKey, ref, dispatch)
      }
    })
  }

  setWontfix(
    workspaceKey: string,
    refs: readonly ReviewEntryRef[],
    wontfix: boolean,
    at: number
  ): void {
    this.transaction(() => {
      for (const ref of refs) {
        adoptFingerprintKeys(this.db, workspaceKey, ref)
        if (wontfix) {
          insertWontfix(this.db, workspaceKey, ref, at)
        } else {
          deleteWontfix(this.db, workspaceKey, ref)
        }
      }
    })
  }

  boardState(): ReviewBoardState {
    return readBoardState(this.db)
  }

  recordProgress(
    workspaceKey: string,
    ids: readonly string[],
    report: {
      at: number
      state: ReviewProgressState
      by: ReviewChecklistReviewer
      itemNumber: number | null
      note: string | null
    }
  ): void {
    this.transaction(() => insertProgress(this.db, workspaceKey, ids, report))
  }

  progress(workspaceKey: string): ReviewItemProgress[] {
    return readProgress(this.db, workspaceKey)
  }
}

let shared: ReviewChecklistDb | null = null

/** The process's one handle on the profile's database; the first call moves the older JSON records in. */
export function getReviewChecklistDb(): ReviewChecklistDb {
  if (!shared) {
    const dir = getProfileUserDataPath()
    shared = ReviewChecklistDb.open(join(dir, REVIEW_CHECKLISTS_DB_FILE), dir)
  }
  return shared
}
