// Flattens the Project explorer's open folders into the rows on screen, as the Files tab does.
import { joinPath } from '@/lib/path'
import type { BotProjectExplorerMember } from './bot-project-explorer-roots'
import { isSamePath } from './bot-project-explorer-roots'
import type { BotProjectExplorerListing } from './use-bot-project-explorer-listings'

/** Rows listed per folder before the rest are summed up; big folders such as node_modules stay cheap. */
export const BOT_PROJECT_EXPLORER_FOLDER_LIMIT = 500

export type BotProjectExplorerEntryRow = {
  kind: 'entry'
  path: string
  name: string
  rootPath: string
  depth: number
  isDirectory: boolean
  isSymlink: boolean
  /** A registered git member of the Project. */
  isGit: boolean
  open: boolean
  loading: boolean
  error: string | null
}

export type BotProjectExplorerNoteRow = {
  kind: 'empty' | 'more'
  key: string
  depth: number
  /** Entries not listed, for 'more'. */
  count: number
}

export type BotProjectExplorerRow = BotProjectExplorerEntryRow | BotProjectExplorerNoteRow

/** Open folders whose every ancestor is open too: the folders whose listings are on screen. */
export function visibleOpenBotProjectFolders(
  roots: readonly BotProjectExplorerMember[],
  expanded: ReadonlySet<string>,
  listings: Record<string, BotProjectExplorerListing>
): string[] {
  const visible: string[] = []
  const walk = (dirPath: string): void => {
    if (!expanded.has(dirPath)) {
      return
    }
    visible.push(dirPath)
    const listing = listings[dirPath]
    if (listing?.state !== 'loaded') {
      return
    }
    for (const entry of listing.entries) {
      if (entry.isDirectory) {
        walk(joinPath(dirPath, entry.name))
      }
    }
  }
  for (const root of roots) {
    walk(root.path)
  }
  return visible
}

export function buildBotProjectExplorerRows(
  roots: readonly BotProjectExplorerMember[],
  members: readonly BotProjectExplorerMember[],
  expanded: ReadonlySet<string>,
  listings: Record<string, BotProjectExplorerListing>,
  limit: number = BOT_PROJECT_EXPLORER_FOLDER_LIMIT
): BotProjectExplorerRow[] {
  const rows: BotProjectExplorerRow[] = []
  const isGitMember = (path: string): boolean =>
    members.some((member) => member.isGit && isSamePath(member.path, path))
  const pushEntry = (
    entry: { path: string; name: string; isDirectory: boolean; isSymlink: boolean },
    rootPath: string,
    depth: number
  ): void => {
    const open = entry.isDirectory && expanded.has(entry.path)
    const listing = open ? listings[entry.path] : undefined
    rows.push({
      kind: 'entry',
      ...entry,
      rootPath,
      depth,
      isGit: entry.isDirectory && isGitMember(entry.path),
      open,
      loading: open && (listing === undefined || listing.state === 'loading'),
      error: listing?.state === 'failed' ? listing.error : null
    })
    if (!open || listing?.state !== 'loaded') {
      return
    }
    if (listing.entries.length === 0) {
      rows.push({ kind: 'empty', key: `${entry.path}\0empty`, depth: depth + 1, count: 0 })
      return
    }
    for (const child of listing.entries.slice(0, limit)) {
      pushEntry(
        {
          path: joinPath(entry.path, child.name),
          name: child.name,
          isDirectory: child.isDirectory,
          isSymlink: child.isSymlink
        },
        rootPath,
        depth + 1
      )
    }
    if (listing.entries.length > limit) {
      rows.push({
        kind: 'more',
        key: `${entry.path}\0more`,
        depth: depth + 1,
        count: listing.entries.length - limit
      })
    }
  }
  for (const root of roots) {
    pushEntry(
      { path: root.path, name: root.label, isDirectory: true, isSymlink: false },
      root.path,
      0
    )
  }
  return rows
}
