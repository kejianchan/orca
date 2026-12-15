// How a review's findings keep their `R-xxxx` ids across re-reviews, and how a re-review merges with the previous
// revision. Ported rule for rule from the reviewer's `render-checklist.mjs` (`normalizeInputEntry`, `assignIds`,
// `render`), which it replaces; the parity tests compare the two.
import {
  REVIEW_GROUP_IDS,
  normalizeReviewTitle,
  reviewEntryFingerprint,
  reviewGroupOfLevel,
  reviewLevelOfTag,
  reviewPrimaryFile,
  type ReviewCheckMark,
  type ReviewGroupId
} from './review-checklist'
import { splitReviewRepoNames, type ReviewReposSource } from './review-checklist-repo-mark'

/** One finding as a revision keeps it. */
export type ReviewRevisionEntry = {
  id: string
  mark: ReviewCheckMark
  tag: string
  group: ReviewGroupId
  subgroup: string | null
  title: string
  /** The title line's location text; null for `（见正文）`. */
  location: string | null
  body: string
  fingerprint: string
  /** Empty until written by the reviewer or derived; see `reposSource`. */
  repos: string[]
  reposSource: ReviewReposSource | null
}

/** A submitted finding after normalizing, before it has an id. */
export type ReviewInputEntry = Omit<ReviewRevisionEntry, 'id' | 'mark'> & {
  id: string | null
  status: ReviewCheckMark | null
}

const ID_TEXT = /^R-\d+$/

function groupOf(tag: string, fallback: unknown): ReviewGroupId {
  const byLevel = reviewGroupOfLevel(reviewLevelOfTag(tag))
  if (byLevel) {
    return byLevel
  }
  return REVIEW_GROUP_IDS.find((id) => id === fallback) ?? 'advice'
}

function locationText(location: unknown): string | null {
  if (!location || (Array.isArray(location) && location.length === 0)) {
    return null
  }
  if (Array.isArray(location)) {
    return location
      .map((part) => String(part))
      .map((part) => (part.includes('`') ? part : `\`${part}\``))
      .join('、')
  }
  const text = String(location)
  return text.includes('`') || !reviewPrimaryFile(text, '') ? text : `\`${text}\``
}

function repoList(repos: unknown): string[] {
  if (typeof repos === 'string') {
    return splitReviewRepoNames(repos)
  }
  return Array.isArray(repos)
    ? splitReviewRepoNames(repos.map((repo) => String(repo)).join(','))
    : []
}

function bodyText(body: unknown): string {
  if (!body) {
    return ''
  }
  if (Array.isArray(body)) {
    return body
      .map((part) => String(part))
      .map((line) => (/^\s*-\s/.test(line) || /^\s+/.test(line) ? line : `- ${line}`))
      .join('\n')
  }
  return String(body).trim()
}

/** One submitted entry as the script read it; throws on an entry without a tag. */
export function normalizeReviewInputEntry(raw: unknown, index: number): ReviewInputEntry {
  const value: Record<string, unknown> = typeof raw === 'object' && raw !== null ? { ...raw } : {}
  if (typeof value.tag !== 'string' || !value.tag.trim()) {
    throw new Error(`entries[${index}] needs a tag such as "P1" or "坏味道·重复代码"`)
  }
  const body = bodyText(value.body)
  const location = locationText(value.location)
  let title = typeof value.title === 'string' ? value.title.trim() : ''
  if (!title) {
    const first = body.split('\n').find((line) => line.trim()) ?? ''
    title = first.replace(/^\s*-\s*/, '').trim() || value.tag
  }
  const status =
    value.status === 'fixed' || value.status === 'wontfix' || value.status === 'open'
      ? value.status
      : null
  const repos = repoList(value.repos)
  return {
    id: typeof value.id === 'string' && ID_TEXT.test(value.id) ? value.id : null,
    repos,
    reposSource: repos.length ? 'explicit' : null,
    tag: value.tag.trim(),
    group: groupOf(value.tag, value.group),
    subgroup:
      typeof value.subgroup === 'string' && value.subgroup.trim() ? value.subgroup.trim() : null,
    title,
    location,
    body,
    status,
    fingerprint: reviewEntryFingerprint(title, location, body)
  }
}

export function reviewIdNumber(id: string): number {
  return Number.parseInt(id.slice(2), 10)
}

export function formatReviewId(n: number): string {
  return `R-${String(n).padStart(4, '0')}`
}

type Matchable = {
  id: string | null
  tag: string
  title: string
  location: string | null
  body: string
  fingerprint: string
}

function fileKey(entry: Matchable): string {
  return `${reviewLevelOfTag(entry.tag) ?? ''}|${reviewPrimaryFile(entry.location, entry.body)}`
}

export type AssignedReviewEntry<E, P> = Omit<E, 'id'> & { id: string; previous: P | null }

/**
 * Gives each new entry the id its finding had in the previous revision and the next free number otherwise. Matching
 * runs in two passes so a loose match never takes an id a closer one needs: first an id the input names, the same
 * fingerprint (title + first file) or the same title; then, for what is left, the one previous entry of the same
 * level naming the same first file. Each previous id is taken once.
 */
export function assignReviewIds<E extends Matchable, P extends Matchable & { id: string }>(
  entries: readonly E[],
  previous: readonly P[],
  highest: number
): AssignedReviewEntry<E, P>[] {
  const free = new Map(previous.filter((entry) => entry.id).map((entry) => [entry.id, entry]))
  const matched: (P | null)[] = entries.map(() => null)
  const take = (index: number, found: P | undefined): boolean => {
    if (!found) {
      return false
    }
    free.delete(found.id)
    matched[index] = found
    return true
  }
  entries.forEach((entry, index) => {
    if (entry.id && free.has(entry.id) && take(index, free.get(entry.id))) {
      return
    }
    if (
      take(
        index,
        [...free.values()].find((p) => p.fingerprint === entry.fingerprint)
      )
    ) {
      return
    }
    const title = normalizeReviewTitle(entry.title)
    take(
      index,
      [...free.values()].find((p) => normalizeReviewTitle(p.title) === title)
    )
  })
  entries.forEach((entry, index) => {
    if (matched[index] || !reviewPrimaryFile(entry.location, entry.body)) {
      return
    }
    const key = fileKey(entry)
    const candidates = [...free.values()].filter((p) => fileKey(p) === key)
    const rivals = entries.filter((e, i) => !matched[i] && fileKey(e) === key)
    if (candidates.length === 1 && rivals.length === 1) {
      take(index, candidates[0])
    }
  })
  let next = highest
  return entries.map((entry, index) => {
    const old = matched[index]
    if (old) {
      return { ...entry, id: old.id, previous: old }
    }
    if (entry.id && !previous.some((p) => p.id === entry.id)) {
      next = Math.max(next, reviewIdNumber(entry.id))
      return { ...entry, id: entry.id, previous: null }
    }
    next += 1
    return { ...entry, id: formatReviewId(next), previous: null }
  })
}

export type ReviewMergeResult = {
  /** The revision's entries: this review's, then the previous revision's it did not report (unless dropped). */
  entries: (ReviewRevisionEntry & { carried: boolean })[]
  reused: string[]
  added: string[]
  /** Carried over from the previous revision; `open` ones the reviewer should confirm. */
  carried: { id: string; mark: ReviewCheckMark }[]
  dropped: string[]
}

/**
 * Merges a review with the workspace's previous revision, as the script's `render` did: ids carry over, the
 * reviewer's own fixed / won't-fix marks carry over unless this review states a status, and what the previous
 * revision had but this review did not report is carried over as it was (or dropped with `dropMissing`).
 */
export function mergeReviewRevision(
  input: readonly ReviewInputEntry[],
  previous: readonly ReviewRevisionEntry[],
  highest: number,
  dropMissing: boolean
): ReviewMergeResult {
  const assigned = assignReviewIds(input, previous, highest).map(
    ({ status, previous: old, ...entry }) => ({
      entry: {
        ...entry,
        // An import without the mark keeps what the previous revision knew.
        ...(entry.repos.length === 0 && old && old.repos.length > 0
          ? { repos: old.repos, reposSource: old.reposSource }
          : {}),
        mark: status ?? (old && old.mark !== 'open' ? old.mark : 'open'),
        carried: false
      },
      reused: old !== null
    })
  )
  const used = new Set(assigned.map(({ entry }) => entry.id))
  const missing = previous.filter((entry) => entry.id && !used.has(entry.id))
  const carried = dropMissing ? [] : missing
  return {
    entries: [
      ...assigned.map(({ entry }) => entry),
      ...carried.map((entry) => ({ ...entry, carried: true }))
    ],
    reused: assigned.filter((a) => a.reused).map(({ entry }) => entry.id),
    added: assigned.filter((a) => !a.reused).map(({ entry }) => entry.id),
    carried: carried.map((entry) => ({ id: entry.id, mark: entry.mark })),
    dropped: dropMissing ? missing.map((entry) => entry.id) : []
  }
}
