// Which repositories a review entry touches, for the board's repository grouping. The first path segment of a
// location (alias already expanded in `entry.locations`) is the repository name.
import {
  expandReviewPath,
  type ReviewChecklist,
  type ReviewChecklistEntry,
  type ReviewPathAlias
} from './review-checklist'

/** The group key of entries whose repository cannot be told. */
export const REVIEW_UNKNOWN_REPO = ''

export function firstSegment(path: string): string | null {
  const trimmed = path.replace(/^(?:\.{1,3}\/)+/, '')
  const slash = trimmed.indexOf('/')
  return slash > 0 ? trimmed.slice(0, slash) : null
}

/**
 * The repositories an entry names, in order of first mention. With the header's commits only their keys count;
 * without, any path's first segment does. Nothing recognised: the lone known repository, else the unknown group.
 */
export function reviewEntryRepos(
  entry: Pick<ReviewChecklistEntry, 'locations'>,
  checklist: Pick<ReviewChecklist, 'commits'>
): string[] {
  const known = Object.keys(checklist.commits)
  const knownSet = new Set(known)
  const repos = new Set<string>()
  for (const location of entry.locations) {
    const segment = firstSegment(location.path)
    if (segment && (known.length === 0 || knownSet.has(segment))) {
      repos.add(segment)
    }
  }
  if (repos.size > 0) {
    return [...repos]
  }
  return known.length === 1 ? known : [REVIEW_UNKNOWN_REPO]
}

// Paths with at least one slash (`...` allowed as a segment) and bare file names, with or without `:line`.
const PATH_TOKEN = /(?<![\w@./-])((?:[\w@.-]+\/)+[\w@.-]*)/g
const FILE_TOKEN = /(?<![\w@./-])([\w@-]+(?:\.[\w@-]+)*\.[A-Za-z]\w{0,7})(?![\w/])/g

/** Every path-like token in `text`, a leading alias expanded; trailing punctuation dropped. */
export function reviewPathTokens(text: string, aliases: readonly ReviewPathAlias[]): string[] {
  const out = new Set<string>()
  for (const match of text.matchAll(PATH_TOKEN)) {
    const token = match[1].replace(/[.-]+$/, '')
    if (token.includes('/')) {
      out.add(expandReviewPath(token, aliases))
    }
  }
  return [...out]
}

/** File names that stand alone (no directory) in `text`. */
export function reviewFileNameTokens(text: string): string[] {
  const inPaths = text.replace(PATH_TOKEN, ' ')
  return [...new Set([...inPaths.matchAll(FILE_TOKEN)].map((match) => match[1]))]
}

/** Derivation step 1: the repositories (keys of the commits) that start a path in the entry's text. */
export function reviewReposFromPaths(paths: readonly string[], known: readonly string[]): string[] {
  const knownSet = new Set(known)
  const repos = new Set<string>()
  for (const path of paths) {
    const segment = firstSegment(path)
    if (segment && knownSet.has(segment)) {
      repos.add(segment)
    }
  }
  return [...repos]
}

/** Derivation step 3: the repositories a `###` heading names, as whole words (`erp` is not `erp-html`). */
export function reviewReposFromHeading(heading: string | null, known: readonly string[]): string[] {
  if (!heading) {
    return []
  }
  return known.filter((repo) => {
    const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`).test(heading)
  })
}
