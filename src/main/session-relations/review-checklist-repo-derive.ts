// Works out the repositories of entries that were stored without any (older checklists), and files them under the
// entry as `derived`. Order: a path that starts with a repository, then files and module directories found in the
// workspace's repository folders, then the `###` heading. Deterministic: the same entry and files give the same answer.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ReviewPathAlias } from '../../shared/session-relations/review-checklist'
import {
  reviewFileNameTokens,
  reviewPathTokens,
  reviewReposFromHeading,
  reviewReposFromPaths
} from '../../shared/session-relations/review-checklist-repos'
import type { ReviewChecklistDb, ReviewRevisionRow, StoredReviewEntry } from './review-checklist-db'

/** The directory a workspace key stands for, or null when it is not known here. */
export type ReviewWorkspaceDirs = (workspaceKey: string) => string | null

const IGNORED_DIRS = new Set([
  'node_modules',
  'target',
  'dist',
  'build',
  'out',
  '.git',
  '.idea',
  '.gradle',
  '.next',
  'coverage'
])
const MAX_DEPTH = 24
const MAX_ENTRIES = 100_000
const INDEX_TTL_MS = 60_000

type RepoIndex = {
  /** File name → its paths relative to the repository, `/`-separated. */
  files: Map<string, string[]>
  dirs: Set<string>
}

/** The folder behind a workspace key (`repoId::path`, or `folder:<id>` through the folder workspaces). */
export function reviewWorkspaceDirOf(
  key: string,
  folders: readonly { id: string; folderPath: string }[]
): string | null {
  if (key.startsWith('folder:')) {
    const id = key.slice('folder:'.length)
    return folders.find((folder) => folder.id === id)?.folderPath ?? null
  }
  const at = key.indexOf('::')
  return at === -1 ? null : key.slice(at + 2) || null
}

async function buildRepoIndex(root: string): Promise<RepoIndex> {
  const index: RepoIndex = { files: new Map(), dirs: new Set() }
  let seen = 0
  let level = [{ abs: root, rel: '' }]
  for (let depth = 0; depth < MAX_DEPTH && level.length > 0 && seen < MAX_ENTRIES; depth += 1) {
    const next: typeof level = []
    for (const dir of level) {
      const entries = await readdir(dir.abs, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        seen += 1
        const rel = dir.rel ? `${dir.rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (!IGNORED_DIRS.has(entry.name)) {
            index.dirs.add(entry.name)
            next.push({ abs: join(dir.abs, entry.name), rel })
          }
        } else if (entry.isFile()) {
          index.files.set(entry.name, [...(index.files.get(entry.name) ?? []), rel])
        }
      }
    }
    level = next
  }
  return index
}

// Repeated board reads must not rescan the disk for entries nothing can place.
const indexCache = new Map<string, { at: number; index: Promise<RepoIndex> }>()

function repoIndexOf(root: string, now: number): Promise<RepoIndex> {
  const cached = indexCache.get(root)
  if (cached && now - cached.at < INDEX_TTL_MS) {
    return cached.index
  }
  const index = buildRepoIndex(root)
  indexCache.set(root, { at: now, index })
  return index
}

function hasFile(index: RepoIndex, suffix: string): boolean {
  const name = suffix.slice(suffix.lastIndexOf('/') + 1)
  return (index.files.get(name) ?? []).some((rel) => rel === suffix || rel.endsWith(`/${suffix}`))
}

const FILE_LIKE = /\.[A-Za-z]\w{0,7}$/

/** The one repository a path token (`erp-core/.../X.java`, `src/a/B.ts`) or a bare file name exists in. */
function repoOfToken(token: string, indexes: ReadonlyMap<string, RepoIndex>): string | null {
  const parts = token.split('/')
  const tail = parts.slice(parts.lastIndexOf('...') + 1).filter(Boolean)
  const file = tail.length > 0 && FILE_LIKE.test(tail.at(-1) ?? '') ? tail.join('/') : null
  const head = parts.find((part) => part && !/^\.+$/.test(part))
  const dir = parts.length > 1 && head && !FILE_LIKE.test(head) ? head : null
  const entries = [...indexes]
  const byFile = file ? entries.filter(([, index]) => hasFile(index, file)) : []
  const hits =
    byFile.length > 0 ? byFile : entries.filter(([, index]) => dir && index.dirs.has(dir))
  return hits.length === 1 ? hits[0][0] : null
}

type DeriveInput = {
  entry: Pick<StoredReviewEntry, 'title' | 'location' | 'body' | 'subgroup'>
  known: string[]
  aliases: ReviewPathAlias[]
}

/** The derived repositories; `settled` says the answer would not change with more of the workspace in view. */
async function deriveRepos(
  { entry, known, aliases }: DeriveInput,
  dir: string | null,
  now: number
): Promise<{ repos: string[]; settled: boolean }> {
  const text = `${entry.location ?? ''}\n${entry.body}`
  const byPath = reviewReposFromPaths(reviewPathTokens(text, aliases), known)
  if (byPath.length > 0) {
    return { repos: byPath, settled: true }
  }
  if (dir) {
    const indexes = new Map<string, RepoIndex>()
    for (const repo of known) {
      indexes.set(repo, await repoIndexOf(join(dir, repo), now))
    }
    const wide = `${entry.title}\n${text}`
    const tokens = [...reviewPathTokens(wide, aliases), ...reviewFileNameTokens(wide)]
    const found = new Set(tokens.flatMap((token) => repoOfToken(token, indexes) ?? []))
    const byFiles = known.filter((repo) => found.has(repo))
    if (byFiles.length > 0) {
      return { repos: byFiles, settled: true }
    }
  }
  const byHeading = reviewReposFromHeading(entry.subgroup, known)
  if (byHeading.length > 0) {
    return { repos: byHeading, settled: dir !== null }
  }
  // A workspace with one repository has nowhere else to put an entry.
  return { repos: known.length === 1 ? known : [], settled: dir !== null }
}

/**
 * Files derived repositories under the entries of these revisions that have none. Without the workspace folder the
 * answer is not filed (it may improve once the folder is known), unless a path already settled it.
 */
export async function backfillDerivedRepos(
  db: ReviewChecklistDb,
  rows: readonly ReviewRevisionRow[],
  dirOf: ReviewWorkspaceDirs | null,
  now = Date.now()
): Promise<void> {
  for (const row of rows) {
    const pending = db.entries(row.id).filter((entry) => entry.reposSource === null)
    if (pending.length === 0) {
      continue
    }
    const known = Object.keys(row.commits)
    const aliases = Object.entries(row.pathAliases).map(([alias, expansion]) => ({
      alias,
      expansion
    }))
    const dir = dirOf?.(row.workspaceKey) ?? null
    for (const entry of pending) {
      const { repos, settled } = await deriveRepos({ entry, known, aliases }, dir, now)
      if (settled && repos.length > 0) {
        db.setDerivedRepos(row.id, entry.id, repos)
      }
    }
  }
}
