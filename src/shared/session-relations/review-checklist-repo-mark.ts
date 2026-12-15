// The `{repo: a, b}` mark that follows an entry's id in a Markdown checklist, and the repository names it carries.
// It stays out of the title, so it never reaches the fingerprint and numbering does not move when it is added.

/** Where an entry's repositories came from: written by the reviewer, or worked out by Orca. */
export type ReviewReposSource = 'explicit' | 'derived'

const REPO_MARK = /^\{repo:\s*([^}]*)\}\s*/i

/** Names separated by commas (ASCII, full-width or 、), trimmed and without repeats. */
export function splitReviewRepoNames(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,，、]/)
        .map((name) => name.trim())
        .filter(Boolean)
    )
  ]
}

/** Takes a leading `{repo: …}` off the text that follows an entry's id. */
export function stripReviewRepoMark(rest: string): { repos: string[]; rest: string } {
  const match = REPO_MARK.exec(rest)
  return match
    ? { repos: splitReviewRepoNames(match[1]), rest: rest.slice(match[0].length).trim() }
    : { repos: [], rest }
}

export function formatReviewRepoMark(repos: readonly string[]): string {
  return repos.length ? `{repo: ${repos.join(', ')}} ` : ''
}
