// Reading the older Markdown checklists on the CLI's side, so an import also works against a remote host.
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'

const CHECKLIST_SUFFIX = '-TODO.md'
const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/

/** `~/…` for a path under the home directory, else the path as it is. */
export function tildeForm(path: string, home: string = homedir()): string {
  return path === home || path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path
}

async function names(path: string): Promise<string[]> {
  return readdir(path).catch(() => [])
}

/** Every `<root>/<bot>/reviews/<date>/<name>-TODO.md`, oldest date first. */
export async function findBotChecklistFiles(
  botsRoot: string = join(homedir(), '.orca', 'bots')
): Promise<string[]> {
  const found: { path: string; date: string }[] = []
  for (const bot of await names(botsRoot)) {
    const reviews = join(botsRoot, bot, 'reviews')
    for (const date of await names(reviews)) {
      if (!DATE_DIR.test(date)) {
        continue
      }
      for (const name of await names(join(reviews, date))) {
        if (name.endsWith(CHECKLIST_SUFFIX)) {
          found.push({ path: join(reviews, date, name), date })
        }
      }
    }
  }
  return found
    .sort((a, b) => a.date.localeCompare(b.date) || a.path.localeCompare(b.path))
    .map((file) => file.path)
}

/** The bot whose home holds a checklist (`…/<bot>/reviews/<date>/<file>`), from its `bot.json`; null when none. */
export async function botOfChecklistPath(
  filePath: string
): Promise<{ id: string; name: string } | null> {
  const reviews = dirname(dirname(filePath))
  if (basename(reviews) !== 'reviews') {
    return null
  }
  try {
    const bot: unknown = JSON.parse(await readFile(join(dirname(reviews), 'bot.json'), 'utf8'))
    if (typeof bot !== 'object' || bot === null || !('id' in bot) || !('name' in bot)) {
      return null
    }
    return typeof bot.id === 'string' && typeof bot.name === 'string'
      ? { id: bot.id, name: bot.name }
      : null
  } catch {
    return null
  }
}
