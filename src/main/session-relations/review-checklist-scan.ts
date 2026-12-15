// Finds and reads the review checklists reviewer bots write under their homes:
// `~/.orca/bots/<bot>/reviews/<YYYY-MM-DD>/<workspace>-TODO.md`. Read only; nothing here writes a checklist.
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseReviewChecklist, reviewIdsIn } from '../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewItemProgress
} from '../../shared/session-relations/review-checklist-board'

const CHECKLIST_SUFFIX = '-TODO.md'
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/
// A checklist is a few hundred lines; anything far bigger is not one.
const MAX_CHECKLIST_BYTES = 2 * 1024 * 1024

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
        itemNumber: item.number,
        itemTitle: item.title,
        itemStatus: item.status
      })
    }
  }
  return [...byId.values()]
}

export type ReviewLinkedItemsReader = (
  pathsByChecklist: ReadonlyMap<string, readonly string[]>
) => Promise<ReadonlyMap<string, readonly ReviewLinkedItem[]>>

/** Reads every checklist and the progress the items linking it report. An unreadable file is skipped. */
export async function readReviewChecklistFiles(
  readLinkedItems: ReviewLinkedItemsReader | null,
  botsRoot: string = defaultBotsRoot(),
  home: string = homedir()
): Promise<ReviewChecklistFile[]> {
  const files: ReviewChecklistFile[] = []
  for (const { path, reviewer } of await findReviewChecklistPaths(botsRoot)) {
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size > MAX_CHECKLIST_BYTES) {
        continue
      }
      const text = await readFile(path, 'utf8')
      files.push({
        path,
        displayPath: tildePath(path, home),
        reviewer,
        modifiedAt: info.mtimeMs,
        checklist: parseReviewChecklist(text, path),
        progress: []
      })
    } catch (error) {
      console.warn('[orchestration-board] could not read a review checklist:', error)
    }
  }
  if (!readLinkedItems || files.length === 0) {
    return files
  }
  // A bot may link the file by its absolute path or in `~` form; both name the same checklist.
  const refs = new Map(files.map((file) => [file.path, [file.path, file.displayPath]]))
  const linked = await readLinkedItems(refs).catch((error: unknown) => {
    console.warn('[orchestration-board] could not read items linking review checklists:', error)
    return new Map<string, readonly ReviewLinkedItem[]>()
  })
  return files.map((file) => ({ ...file, progress: reviewProgressOf(linked.get(file.path) ?? []) }))
}
