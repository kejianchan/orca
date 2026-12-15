// A reviewer bot's review checklist (`~/.orca/bots/<bot>/reviews/<date>/<workspace>-TODO.md`), as the Orchestration
// Board reads it. The board only reads these files: dispatch progress and "won't fix" marks live in the board's own
// store, and the reviewer's [x] / [~] stay the final word.
//
// Two formats are read. The current one (written by the reviewer's `review-checklist` skill script) carries a front
// matter with the workspace key and a fixed `{R-xxxx}` id per entry. The older hand-written one has neither: its
// entries are keyed by a fingerprint of title + first file, and the workspace is matched by the file name.
// The fingerprint below must stay identical to the skill script's (`fingerprint()` in render-checklist.mjs).

import {
  aliasesFromHeaderLine,
  commitsFromHeader,
  readFrontMatter
} from './review-checklist-front-matter'
import { stripReviewRepoMark, type ReviewReposSource } from './review-checklist-repo-mark'

export type { ReviewReposSource } from './review-checklist-repo-mark'

/** `[ ]` open, `[x]` the reviewer confirmed it fixed on re-review, `[~]` the owner decided not to fix it. */
export type ReviewCheckMark = 'open' | 'fixed' | 'wontfix'

/** The three groups the board shows: P0 and P1 are severe, P2 advice, code smells their own group. */
export const REVIEW_GROUP_IDS = ['severe', 'advice', 'smell'] as const
export type ReviewGroupId = (typeof REVIEW_GROUP_IDS)[number]

/** The entry's level, for its colour: P0/P1/P2, a smell, or unknown. */
export type ReviewLevel = 'P0' | 'P1' | 'P2' | 'smell' | null

export type ReviewLocation = {
  /** As written, e.g. `uq/kernel/perm/UqVisibility.java:131`. */
  text: string
  /** The path with its alias expanded (`uq/` → its full prefix); still relative to the workspace. */
  path: string
  line: number | null
}

export type ReviewChecklistEntry = {
  /** `R-0001`; null in an older checklist. */
  id: string | null
  /** The id, else `fp:<fingerprint>`: what the board keys its records by. */
  key: string
  fingerprint: string
  mark: ReviewCheckMark
  /** The bracketed tag as written, e.g. `P1·待确认` or `坏味道·重复代码`. */
  tag: string
  level: ReviewLevel
  group: ReviewGroupId
  /** The `###` heading it sits under (e.g. `同步与对账`), if any. */
  subgroup: string | null
  title: string
  /** The title line's location text; null when the entry names none there (`（见正文）`). */
  location: string | null
  /** Every `file:line` the entry names, title line first. */
  locations: ReviewLocation[]
  /** The indented lines under the entry, dedented. */
  body: string
  /** The repositories it belongs to; empty when none is written or could be worked out. */
  repos: string[]
  /** `explicit`: the reviewer wrote them; `derived`: Orca worked them out; null: neither. */
  reposSource: ReviewReposSource | null
}

export type ReviewPathAlias = { alias: string; expansion: string }

export type ReviewChecklist = {
  format: 'v1' | 'legacy'
  /** The board workspace key the front matter names (`repoId::path` or `folder:<id>`); null in an older file. */
  workspace: string | null
  /** The workspace's name: the front matter's, else the file name before `-TODO.md`. */
  workspaceName: string
  /** `YYYY-MM-DD`: the front matter's, else the date directory. */
  reviewedAt: string | null
  /** Repository → commit, as reviewed. */
  commits: Record<string, string>
  /** The `#` title line. */
  title: string
  aliases: ReviewPathAlias[]
  entries: ReviewChecklistEntry[]
}

const ENTRY_LINE = /^- \[( |x|X|~)\] \[([^\]]+)\]\s*(.*)$/
const ID_PREFIX = /^\{(R-\d+)\}\s*/
const TITLE_SEPARATOR = ' — '
export const REVIEW_NO_LOCATION = '（见正文）'
// `path/to/File.ext:12`, `File.ext:12-30,40`; the path may start with an alias such as `uq/` or with `.../`.
const LOCATION_PATTERN = /((?:\.\.\.\/|[\w@.-]+\/)*[\w@.-]+\.[A-Za-z][\w]{0,7}):(\d+)/g

/** FNV-1a, 32 bit, over the UTF-8 bytes, as hex: small, stable and the same in the skill script. */
export function fnv1a32(text: string): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function normalizeReviewTitle(title: string): string {
  return title.replace(/`/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** The file part of the entry's first location, without line numbers. */
export function reviewPrimaryFile(location: string | null, body: string): string {
  const source = `${location ?? ''}\n${body}`
  LOCATION_PATTERN.lastIndex = 0
  const match = LOCATION_PATTERN.exec(source)
  return match ? match[1] : ''
}

/** Identifies the same finding across reviews when it has no id: its title and the file it names first. */
export function reviewEntryFingerprint(title: string, location: string | null, body = ''): string {
  return fnv1a32(`${normalizeReviewTitle(title)}|${reviewPrimaryFile(location, body)}`)
}

export function reviewLevelOfTag(tag: string): ReviewLevel {
  const head = tag.split('·')[0]?.trim().toUpperCase() ?? ''
  if (head === 'P0' || head === 'P1' || head === 'P2') {
    return head
  }
  return tag.includes('坏味道') || /smell/i.test(tag) ? 'smell' : null
}

export function reviewGroupOfHeading(heading: string): ReviewGroupId | null {
  if (/坏味道|smell/i.test(heading)) {
    return 'smell'
  }
  if (/严重|P0|P1/i.test(heading)) {
    return 'severe'
  }
  if (/建议|P2/i.test(heading)) {
    return 'advice'
  }
  return null
}

export function reviewGroupOfLevel(level: ReviewLevel): ReviewGroupId | null {
  if (level === 'P0' || level === 'P1') {
    return 'severe'
  }
  if (level === 'P2') {
    return 'advice'
  }
  return level === 'smell' ? 'smell' : null
}

function markOf(raw: string): ReviewCheckMark {
  if (raw === 'x' || raw === 'X') {
    return 'fixed'
  }
  return raw === '~' ? 'wontfix' : 'open'
}

/** Expands a leading alias (`uq/…`) to the path it stands for. */
export function expandReviewPath(path: string, aliases: readonly ReviewPathAlias[]): string {
  for (const { alias, expansion } of aliases) {
    if (path.startsWith(alias)) {
      return expansion + path.slice(alias.length)
    }
  }
  return path
}

export function extractReviewLocations(
  text: string,
  aliases: readonly ReviewPathAlias[]
): ReviewLocation[] {
  const out: ReviewLocation[] = []
  const seen = new Set<string>()
  LOCATION_PATTERN.lastIndex = 0
  for (const match of text.matchAll(LOCATION_PATTERN)) {
    const raw = match[0]
    if (seen.has(raw)) {
      continue
    }
    seen.add(raw)
    const line = Number.parseInt(match[2], 10)
    out.push({
      text: raw,
      path: expandReviewPath(match[1], aliases),
      line: Number.isFinite(line) ? line : null
    })
  }
  return out
}

function fileStem(fileName: string): string {
  const base = fileName.split(/[\\/]/).at(-1) ?? fileName
  return base.replace(/\.md$/i, '').replace(/-TODO$/i, '')
}

function dateOfPath(fileName: string): string | null {
  const parts = fileName.split(/[\\/]/)
  const dir = parts.at(-2) ?? ''
  return /^\d{4}-\d{2}-\d{2}$/.test(dir) ? dir : null
}

function dedent(lines: readonly string[]): string {
  const indents = lines
    .filter((line) => line.trim())
    .map((line) => /^\s*/.exec(line)?.[0].length ?? 0)
  const cut = indents.length ? Math.min(...indents) : 0
  return lines
    .map((line) => line.slice(Math.min(cut, /^\s*/.exec(line)?.[0].length ?? 0)))
    .join('\n')
    .trim()
}

function firstBullet(body: string): string {
  const line = body.split('\n').find((candidate) => candidate.trim()) ?? ''
  return line.replace(/^\s*-\s*/, '').trim()
}

/**
 * Reads a checklist file. `filePath` gives the fallbacks an older file needs: its workspace name (file name) and
 * review date (date directory). Never throws; a file with no entries reads as an empty checklist.
 */
export function parseReviewChecklist(text: string, filePath: string): ReviewChecklist {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const front = readFrontMatter(lines)
  const start = front?.bodyStart ?? 0
  const fields = front?.fields ?? {}
  const v1 = Boolean(front && (fields['orca-review'] || fields.workspace))
  let aliases: ReviewPathAlias[] = Object.entries(front?.nested.pathAliases ?? {}).map(
    ([alias, expansion]) => ({ alias, expansion })
  )
  const header: string[] = []
  let title = ''
  let group: ReviewGroupId | null = null
  let subgroup: string | null = null
  const entries: ReviewChecklistEntry[] = []
  let seenEntry = false

  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.startsWith('# ')) {
      title ||= line.slice(2).trim()
      continue
    }
    if (line.startsWith('## ')) {
      group = reviewGroupOfHeading(line.slice(3))
      subgroup = null
      continue
    }
    if (line.startsWith('### ')) {
      subgroup = line.slice(4).trim() || null
      continue
    }
    const entry = ENTRY_LINE.exec(line)
    if (!entry) {
      if (!seenEntry) {
        header.push(line)
      }
      continue
    }
    seenEntry = true
    const bodyLines: string[] = []
    let next = index + 1
    while (next < lines.length) {
      const candidate = lines[next]
      if (candidate.trim() === '') {
        // A blank line belongs to the entry only when indented text follows it.
        const after = lines.slice(next + 1).find((rest) => rest.trim() !== '')
        if (after === undefined || !/^\s+/.test(after)) {
          break
        }
        bodyLines.push('')
        next += 1
        continue
      }
      if (!/^\s+/.test(candidate)) {
        break
      }
      bodyLines.push(candidate)
      next += 1
    }
    index = next - 1
    const [, rawMark, tag, rawRest] = entry
    let rest = rawRest.trim()
    const idMatch = ID_PREFIX.exec(rest)
    const id = idMatch ? idMatch[1] : null
    if (idMatch) {
      rest = rest.slice(idMatch[0].length).trim()
    }
    const marked = stripReviewRepoMark(rest)
    rest = marked.rest
    const at = rest.indexOf(TITLE_SEPARATOR)
    let entryTitle = at === -1 ? rest : rest.slice(0, at).trim()
    const rawLocation = at === -1 ? '' : rest.slice(at + TITLE_SEPARATOR.length).trim()
    const location = rawLocation && rawLocation !== REVIEW_NO_LOCATION ? rawLocation : null
    const body = dedent(bodyLines)
    if (!entryTitle) {
      entryTitle = firstBullet(body) || tag
    }
    const level = reviewLevelOfTag(tag)
    const fingerprint = reviewEntryFingerprint(entryTitle, location, body)
    if (aliases.length === 0) {
      aliases = header.flatMap(aliasesFromHeaderLine)
    }
    entries.push({
      id,
      key: id ?? `fp:${fingerprint}`,
      fingerprint,
      mark: markOf(rawMark),
      tag,
      level,
      group: reviewGroupOfLevel(level) ?? group ?? 'advice',
      subgroup,
      title: entryTitle,
      location,
      locations: extractReviewLocations(`${location ?? ''}\n${body}`, aliases),
      body,
      repos: marked.repos,
      reposSource: marked.repos.length ? 'explicit' : null
    })
  }

  if (aliases.length === 0) {
    aliases = header.flatMap(aliasesFromHeaderLine)
  }
  const commits = front?.nested.commits ?? commitsFromHeader(header)
  return {
    format: v1 ? 'v1' : 'legacy',
    workspace: fields.workspace?.trim() || null,
    workspaceName: fields.workspaceName?.trim() || fileStem(filePath),
    reviewedAt: fields.reviewedAt?.trim() || dateOfPath(filePath),
    commits,
    title,
    aliases,
    entries
  }
}

export type ReviewEntryCounts = { open: number; total: number }

/** Open = neither confirmed fixed nor declined in the file; the board narrows it further with its own state. */
export function countReviewEntries(entries: readonly ReviewChecklistEntry[]): ReviewEntryCounts {
  return {
    open: entries.filter((entry) => entry.mark === 'open').length,
    total: entries.length
  }
}

/** `R-0001` ids named anywhere in `text` (a bot item comment, a close note). */
export function reviewIdsIn(text: string): string[] {
  return [...new Set(text.match(/\bR-\d{2,}\b/g) ?? [])]
}
