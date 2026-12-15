// Finds the Markdown review checklists reviewer bots wrote under their homes
// (`~/.orca/bots/<bot>/reviews/<YYYY-MM-DD>/<workspace>-TODO.md`) that were not imported yet, and reads what the
// bot items linking such a file report. Read only.
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { reviewIdsIn } from '../../shared/session-relations/review-checklist'
import type {
  ReviewItemProgress,
  ReviewUnimportedFile
} from '../../shared/session-relations/review-checklist-board'

const CHECKLIST_SUFFIX = '-TODO.md'
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/

export function defaultBotsRoot(): string {
  return join(homedir(), '.orca', 'bots')
}

/** `~/…` for a path under the home directory, else the path as it is. */
export function tildePath(path: string, home: string = homedir()): string {
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

async function listDir(path: string): Promise<string[]> {
  try {
    return await readdir(path)
  } catch {
    return []
  }
}

/** Every checklist file under the bots' homes, newest review date first. */
export async function findReviewChecklistPaths(
  botsRoot: string = defaultBotsRoot()
): Promise<{ path: string; reviewer: string }[]> {
  const found: { path: string; reviewer: string; date: string }[] = []
  for (const bot of await listDir(botsRoot)) {
    const reviews = join(botsRoot, bot, 'reviews')
    for (const date of await listDir(reviews)) {
      if (!DATE_DIR.test(date)) {
        continue
      }
      for (const name of await listDir(join(reviews, date))) {
        if (name.endsWith(CHECKLIST_SUFFIX)) {
          found.push({ path: join(reviews, date, name), reviewer: bot, date })
        }
      }
    }
  }
  return found
    .sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path))
    .map(({ path, reviewer }) => ({ path, reviewer }))
}

/** One bot item that links a checklist file: its number, title, status and what its comments say. */
export type ReviewLinkedItem = {
  number: number
  title: string
  status: string
  /** Comment texts and the close note, oldest first. */
  texts: string[]
}

/** Entry ids each linked item names, newest item last so its status wins for an id it shares with an older one. */
export function reviewProgressOf(items: readonly ReviewLinkedItem[]): ReviewItemProgress[] {
  const byId = new Map<string, ReviewItemProgress>()
  for (const item of [...items].sort((a, b) => a.number - b.number)) {
    for (const id of reviewIdsIn(item.texts.join('\n'))) {
      byId.set(id, {
        id,
        state: item.status === 'done' ? 'done' : 'working',
        at: 0,
        source: 'item',
        by: null,
        itemNumber: item.number,
        itemTitle: item.title,
        note: null
      })
    }
  }
  return [...byId.values()]
}

export type ReviewLinkedItemsReader = (
  pathsByChecklist: ReadonlyMap<string, readonly string[]>
) => Promise<ReadonlyMap<string, readonly ReviewLinkedItem[]>>

/** Checklist files under the bots' homes whose `~` form was not imported, oldest review date first. */
export async function findUnimportedReviewFiles(
  imported: ReadonlySet<string>,
  botsRoot: string = defaultBotsRoot(),
  home: string = homedir()
): Promise<ReviewUnimportedFile[]> {
  const found = await findReviewChecklistPaths(botsRoot)
  return found
    .map(({ path }) => ({ path, displayPath: tildePath(path, home) }))
    .filter((file) => !imported.has(file.displayPath) && !imported.has(file.path))
    .toReversed()
}
