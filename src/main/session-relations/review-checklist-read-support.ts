// Reads shared by the board and the list command: older files' linked-item progress, and what a revision changed.
import { homedir } from 'node:os'
import type {
  ReviewItemProgress,
  ReviewRevisionDelta
} from '../../shared/session-relations/review-checklist-board'
import { reviewProgressOf, tildePath, type ReviewLinkedItemsReader } from './review-checklist-scan'
import type { ReviewRevisionRow } from './review-checklist-db'

/** Progress an older file's linked items report, for each imported revision of the given rows. */
export async function linkedItemProgress(
  rows: readonly ReviewRevisionRow[],
  readLinkedItems: ReviewLinkedItemsReader | null
): Promise<Map<string, ReviewItemProgress[]>> {
  const out = new Map<string, ReviewItemProgress[]>()
  const imported = rows.filter((row) => row.source === 'import' && row.sourcePath)
  if (!readLinkedItems || imported.length === 0) {
    return out
  }
  // An item may link the file by its absolute path or in `~` form; both name the same checklist.
  const home = homedir()
  const refs = new Map(
    imported.map((row) => {
      const written = row.sourcePath ?? ''
      const absolute = written.startsWith('~/') ? `${home}${written.slice(1)}` : written
      return [row.id, [...new Set([absolute, tildePath(absolute, home)])]]
    })
  )
  const linked = await readLinkedItems(refs).catch((error: unknown) => {
    console.warn('[review-checklist] could not read items linking review checklists:', error)
    return new Map()
  })
  for (const row of imported) {
    out.set(row.id, reviewProgressOf(linked.get(row.id) ?? []))
  }
  return out
}

export function reviewRevisionDelta(
  previous: readonly { id: string | null; mark: string }[],
  current: readonly { id: string | null; mark: string }[]
): ReviewRevisionDelta {
  const before = new Map(previous.map((entry) => [entry.id, entry.mark]))
  const ids = (keep: (id: string, mark: string) => boolean): string[] =>
    current.flatMap((entry) => (entry.id && keep(entry.id, entry.mark) ? [entry.id] : []))
  return {
    added: ids((id) => !before.has(id)),
    fixed: ids((id, mark) => mark === 'fixed' && before.has(id) && before.get(id) !== 'fixed')
  }
}
