// The board's "by workspace" view: every dispatched worker grouped by the workspace it runs in. Main sessions are
// dispatchers, not workspace work, so they form no group; a dispatcher filter picks whose workers show.
import type { Bot } from '../../../../shared/bot-types'
import {
  boardNodeBot,
  boardNodeTitle,
  boardRootTitle,
  ORCHESTRATION_RECENT_WINDOW_MS,
  walkBoardNode,
  type BoardNode,
  type BoardRoot,
  type BoardStatus
} from './orchestration-board-model'
import type { BoardWorkspaceStatusId } from '../../../../shared/session-relations/board-workspace-status'
import { isBoardSettledStatus } from './orchestration-board-fold'
import { boardNodeNeedsAttention } from './orchestration-board-delivery-review'
import { parseBoardTime } from './orchestration-board-format'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'

/** The group of workers whose directory lies in no Orca workspace, or whom nothing places. */
export const BOARD_UNRESOLVED_WORKSPACE = 'unresolved'

/** Who started an orchestration: one bot (all its chats), or a terminal CLI main session. */
export type BoardDispatcherKey = `bot:${string}` | 'terminal'

export function boardDispatcherKey(root: BoardRoot, bots: readonly Bot[]): BoardDispatcherKey {
  const bot = boardNodeBot(root.node, bots)
  return bot ? `bot:${bot.id}` : 'terminal'
}

export type BoardDispatcher = {
  key: BoardDispatcherKey
  bot: Bot | null
  /** Workers this dispatcher's orchestrations hold. */
  workers: number
}

/** The dispatchers the filter offers, bots by name, then terminal main sessions. */
export function boardDispatchers(
  roots: readonly BoardRoot[],
  bots: readonly Bot[]
): BoardDispatcher[] {
  const byKey = new Map<BoardDispatcherKey, BoardDispatcher>()
  for (const root of roots) {
    const bot = boardNodeBot(root.node, bots)
    const key: BoardDispatcherKey = bot ? `bot:${bot.id}` : 'terminal'
    const existing = byKey.get(key)
    if (existing) {
      existing.workers += root.descendantCount
    } else {
      byKey.set(key, { key, bot, workers: root.descendantCount })
    }
  }
  return [...byKey.values()].sort((a, b) => {
    if (!a.bot || !b.bot) {
      return a.bot ? -1 : b.bot ? 1 : 0
    }
    return a.bot.name.localeCompare(b.bot.name)
  })
}

export type BoardWorkspaceEntry = {
  node: BoardNode
  /** The conversation that dispatched it: the main session, or a worker that dispatched in turn. */
  parent: BoardNode
  root: BoardRoot
  lastActivityAt: number
  /** Dispatched within the last day, or its dispatch is still live. */
  recent: boolean
}

/**
 * `active` groups list first; `released` holds workspaces the board marks released once none of their workers is
 * still open; `history` holds groups that are all settled and quiet for a day; `unresolved` last.
 */
export type BoardWorkspaceSection = 'active' | 'released' | 'history' | 'unresolved'

export type BoardWorkspaceGroup = {
  /** The workspace key, or {@link BOARD_UNRESOLVED_WORKSPACE}. */
  key: string
  /** The workspace as the first worker placed in it names it; null for the unresolved group. */
  workspace: BoardNodeWorkspace | null
  entries: BoardWorkspaceEntry[]
  counts: Partial<Record<BoardStatus, number>>
  /** Workers waiting on an answer or a review, or failed. */
  attention: number
  lastActivityAt: number
  section: BoardWorkspaceSection
}

function entryActivity(node: BoardNode): number {
  return Math.max(
    parseBoardTime(node.session?.updatedAt ?? node.session?.modifiedAt) ?? 0,
    node.dispatchedAt ?? 0,
    node.endedAt ?? 0
  )
}

function isQuietStatus(status: BoardStatus | null): boolean {
  return isBoardSettledStatus(status) || status === 'archived'
}

/**
 * Workers grouped by the workspace they run in, newest activity first within each section. `include` drops workers
 * (dispatcher, search and status filters); a group left without workers is dropped with them. Workers in a workspace
 * that Orca no longer lists are left out entirely.
 */
export function buildBoardWorkspaceGroups(
  roots: readonly BoardRoot[],
  workspaces: ReadonlyMap<string, BoardNodeWorkspace>,
  options: {
    now: number
    include?: (entry: BoardWorkspaceEntry) => boolean
    /** The board's own status of a workspace, by its key; without it no group counts as released. */
    statusOf?: (workspaceKey: string) => BoardWorkspaceStatusId
  }
): BoardWorkspaceGroup[] {
  const recentSince = options.now - ORCHESTRATION_RECENT_WINDOW_MS
  const groups = new Map<string, BoardWorkspaceGroup>()
  for (const root of roots) {
    const byId = new Map<string, BoardNode>()
    walkBoardNode(root.node, (node) => {
      byId.set(node.id, node)
      const parent = node.parentId ? byId.get(node.parentId) : undefined
      if (!parent || node.status === null) {
        return
      }
      const lastActivityAt = entryActivity(node)
      const entry: BoardWorkspaceEntry = {
        node,
        parent,
        root,
        lastActivityAt,
        recent: node.latest?.live !== undefined || (node.dispatchedAt ?? 0) >= recentSince
      }
      if (options.include && !options.include(entry)) {
        return
      }
      const workspace = workspaces.get(node.id) ?? null
      // Why: a key with no info means the workspace is gone from Orca; its history is hidden rather than grouped.
      if (workspace?.key && !workspace.info) {
        return
      }
      const key = workspace?.key ?? BOARD_UNRESOLVED_WORKSPACE
      let group = groups.get(key)
      if (!group) {
        group = {
          key,
          workspace: workspace?.key ? workspace : null,
          entries: [],
          counts: {},
          attention: 0,
          lastActivityAt: 0,
          section: key === BOARD_UNRESOLVED_WORKSPACE ? 'unresolved' : 'active'
        }
        groups.set(key, group)
      }
      group.entries.push(entry)
      group.counts[node.status] = (group.counts[node.status] ?? 0) + 1
      if (boardNodeNeedsAttention(node)) {
        group.attention++
      }
      group.lastActivityAt = Math.max(group.lastActivityAt, lastActivityAt)
    })
  }
  const out = [...groups.values()]
  for (const group of out) {
    group.entries.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    if (group.section !== 'active') {
      continue
    }
    const allQuiet = group.entries.every(
      (entry) => isQuietStatus(entry.node.status) && !boardNodeNeedsAttention(entry.node)
    )
    // Why only once quiet: a released workspace whose worker still runs or waits keeps that work in sight.
    const statusKey = group.workspace?.info?.key
    if (allQuiet && statusKey && options.statusOf?.(statusKey) === 'released') {
      group.section = 'released'
    } else if (allQuiet && group.entries.every((entry) => !entry.recent)) {
      group.section = 'history'
    }
  }
  const order: Record<BoardWorkspaceSection, number> = {
    active: 0,
    released: 1,
    history: 2,
    unresolved: 3
  }
  return out.sort(
    (a, b) => order[a.section] - order[b.section] || b.lastActivityAt - a.lastActivityAt
  )
}

/** The workers "Hide completed" folds within a group: settled ones, unless one is selected. */
export function splitBoardWorkspaceEntries(
  entries: readonly BoardWorkspaceEntry[],
  options: { fold: boolean; keepVisible: string | null }
): { shown: BoardWorkspaceEntry[]; folded: BoardWorkspaceEntry[] } {
  if (!options.fold) {
    return { shown: [...entries], folded: [] }
  }
  const shown: BoardWorkspaceEntry[] = []
  const folded: BoardWorkspaceEntry[] = []
  for (const entry of entries) {
    if (
      isBoardSettledStatus(entry.node.status) &&
      !boardNodeNeedsAttention(entry.node) &&
      entry.node.id !== options.keepVisible
    ) {
      folded.push(entry)
    } else {
      shown.push(entry)
    }
  }
  return { shown, folded }
}

/** Who dispatched the worker: "<Bot> · Home" for a bot's main session, else the dispatching conversation's title. */
export function boardEntryOrigin(entry: BoardWorkspaceEntry, bots: readonly Bot[]): string {
  if (entry.parent.parentId !== null) {
    return boardNodeTitle(entry.parent)
  }
  return boardRootTitle(entry.parent, boardNodeBot(entry.root.node, bots))
}
