import {
  aiVaultAgentLabel,
  isAiVaultAgent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  SessionRelationAwaiting,
  SessionRelationEnd,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import type { Bot } from '../../../../shared/bot-types'
import { resolveWorkspaceAgent } from '../../../../shared/bots/workspace-agent-resolution'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { buildRelationForest, type RelationTreeNode } from './session-relation-tree'

/** Roots whose records are all older than this, and have no live dispatch left, read as archive-only. */
export const ORCHESTRATION_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * What the board can tell about a worker's latest dispatch. `running` merges the dispatch states "dispatched" and
 * "running": the dispatch row has no separate signal for the worker having started, so they cannot be told apart.
 * `waiting` is an open question or a finished report that waits on a user answer; `review` is a finished report that
 * waits on the user accepting the result.
 */
export type BoardStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'review'
  | 'completed'
  | 'failed'
  | 'archived'

export const BOARD_STATUSES: readonly BoardStatus[] = [
  'running',
  'waiting',
  'review',
  'pending',
  'completed',
  'failed',
  'archived'
]

/** The statuses the toolbar can filter by; archived rows carry no state to filter on. */
export const BOARD_FILTER_STATUSES: readonly BoardStatus[] = [
  'running',
  'waiting',
  'review',
  'pending',
  'completed',
  'failed'
]

/** One dispatch the parent sent to this conversation; a worker can be dispatched again for follow-ups. */
export type BoardDispatch = {
  dispatchId: string
  status: BoardStatus
  dispatchedAt: number
  endedAt: number | null
}

export type BoardNode = {
  /** The provider's session id, the key relation records use. */
  id: string
  agent: string
  /** Absent when Session History no longer lists the conversation. */
  session: AiVaultSession | null
  parentId: string | null
  /** The latest dispatch, whose state the node shows. */
  dispatchId: string | null
  /** Null for a root: a coordinator has no dispatch of its own. */
  status: BoardStatus | null
  circuitBroken: boolean
  failureReason: string | null
  pendingQuestion: string | null
  /** When the parent sent the latest dispatch. */
  dispatchedAt: number | null
  endedAt: number | null
  /** Every dispatch from the parent, oldest first; empty for a root. */
  dispatches: BoardDispatch[]
  children: BoardNode[]
}

export type BoardRootGroup = 'recent' | 'older'

export type BoardRoot = {
  node: BoardNode
  group: BoardRootGroup
  descendantCount: number
  counts: Record<BoardStatus, number>
  /** Workers waiting on an answer or a review, or failed: what a person should look at. */
  attention: number
  lastActivityAt: number
}

type BoardTreeSession = {
  id: string
  sessionId: string
  title: string
  vault: AiVaultSession | null
  agent: string
}

function emptyCounts(): Record<BoardStatus, number> {
  return {
    pending: 0,
    running: 0,
    waiting: 0,
    review: 0,
    completed: 0,
    failed: 0,
    archived: 0
  }
}

type DerivedStatus = Pick<
  BoardNode,
  'status' | 'circuitBroken' | 'failureReason' | 'pendingQuestion' | 'endedAt'
>

function completedStatus(awaiting: SessionRelationAwaiting | undefined): BoardStatus {
  return awaiting === 'review' ? 'review' : awaiting === 'reply' ? 'waiting' : 'completed'
}

/**
 * Live dispatch state wins while the row exists; the kept final state covers it after retirement; neither means
 * archived. A completed dispatch whose report declared it waits on the user reads as `review` or `waiting`.
 */
export function deriveBoardStatus(relation: SessionRelationView): DerivedStatus {
  const live = relation.live
  if (live) {
    const pendingQuestion = live.pendingQuestion ?? null
    switch (live.status) {
      case 'pending':
        return base('pending', pendingQuestion)
      case 'dispatched':
        return base(pendingQuestion ? 'waiting' : 'running', pendingQuestion)
      case 'completed':
        return { ...base(completedStatus(live.awaiting), null), endedAt: live.endedAt ?? null }
      case 'failed':
      case 'circuit_broken':
        return {
          ...base('failed', null),
          circuitBroken: live.status === 'circuit_broken',
          failureReason: live.failureReason ?? relation.finalState?.failureReason ?? null,
          endedAt: live.endedAt ?? null
        }
    }
  }
  const final = relation.finalState
  if (final) {
    return final.status === 'completed'
      ? { ...base(completedStatus(final.awaiting), null), endedAt: final.endedAt }
      : {
          ...base('failed', null),
          circuitBroken: final.status === 'circuit_broken',
          failureReason: final.failureReason ?? null,
          endedAt: final.endedAt
        }
  }
  return base('archived', null)
}

function base(status: BoardStatus, pendingQuestion: string | null): DerivedStatus {
  return { status, circuitBroken: false, failureReason: null, pendingQuestion, endedAt: null }
}

function sessionTime(session: AiVaultSession | null): number {
  const parsed = Date.parse(session?.updatedAt ?? session?.modifiedAt ?? '')
  return Number.isNaN(parsed) ? 0 : parsed
}

/** Several hosts can list the same conversation; the most recently touched listing represents it. */
function indexSessions(sessions: readonly AiVaultSession[]): Map<string, AiVaultSession> {
  const bySessionId = new Map<string, AiVaultSession>()
  for (const session of sessions) {
    const existing = bySessionId.get(session.sessionId)
    if (!existing || sessionTime(session) > sessionTime(existing)) {
      bySessionId.set(session.sessionId, session)
    }
  }
  return bySessionId
}

export function boardAgentLabel(agent: string): string {
  return isAiVaultAgent(agent) ? aiVaultAgentLabel(agent) : agent
}

function shortId(sessionId: string): string {
  return sessionId.length > 8 ? sessionId.slice(0, 8) : sessionId
}

export function boardNodeTitle(node: BoardNode): string {
  const title = node.session?.title.trim()
  return title ? title : shortId(node.id)
}

/**
 * The bot whose chat this conversation is, by the chat's workspace: a bot's chats live in its home folder workspace.
 * Null when Session History no longer lists it, it is not a native chat (a terminal CLI), or no bot owns that home.
 */
export function boardNodeBot(node: BoardNode, bots: readonly Bot[]): Bot | null {
  const workspaceId = node.session?.structuredSession?.workspaceId ?? null
  // The board lists this computer's sessions only, so only a bot on this host can own one.
  return resolveWorkspaceAgent(bots, workspaceId, LOCAL_EXECUTION_HOST_ID)?.agent ?? null
}

/** A main session as the root list names it: "<Bot> · <title>" for a bot's chat (every bot's Home is titled "Home"). */
export function boardRootTitle(node: BoardNode, bot: Pick<Bot, 'name'> | null): string {
  const title = boardNodeTitle(node)
  return bot ? `${bot.name} · ${title}` : title
}

export function walkBoardNode(node: BoardNode, visit: (node: BoardNode) => void): void {
  visit(node)
  for (const child of node.children) {
    walkBoardNode(child, visit)
  }
}

/** Main→worker trees for every conversation the relation records name; a recorded id Session History lacks still gets a node. */
export function buildOrchestrationBoard(
  relations: readonly SessionRelationView[],
  sessions: readonly AiVaultSession[],
  now: number
): BoardRoot[] {
  if (relations.length === 0) {
    return []
  }
  const vaultBySessionId = indexSessions(sessions)
  const ordered = [...relations].sort((a, b) => a.recordedAt - b.recordedAt)
  // The forest places a child under its earliest record's parent; that parent's dispatches, oldest first, are its history.
  const firstParentByChild = new Map<string, string>()
  const dispatchesByChild = new Map<string, SessionRelationView[]>()
  const ends = new Map<string, SessionRelationEnd>()
  for (const relation of ordered) {
    const childId = relation.child.sessionId
    if (!firstParentByChild.has(childId)) {
      firstParentByChild.set(childId, relation.parent.sessionId)
    }
    if (firstParentByChild.get(childId) === relation.parent.sessionId) {
      const list = dispatchesByChild.get(childId)
      if (list) {
        list.push(relation)
      } else {
        dispatchesByChild.set(childId, [relation])
      }
    }
    // A child is listed before its parent so siblings keep their dispatch order.
    if (!ends.has(relation.child.sessionId)) {
      ends.set(relation.child.sessionId, relation.child)
    }
    if (!ends.has(relation.parent.sessionId)) {
      ends.set(relation.parent.sessionId, relation.parent)
    }
  }
  const treeSessions: BoardTreeSession[] = [...ends.values()].map((end) => {
    const vault = vaultBySessionId.get(end.sessionId) ?? null
    return {
      id: end.sessionId,
      sessionId: end.sessionId,
      title: vault?.title ?? '',
      vault,
      agent: vault?.agent ?? end.agent
    }
  })
  const forest = buildRelationForest(treeSessions, treeSessions, ordered, {
    includeAncestors: false
  })

  const toNode = (tree: RelationTreeNode<BoardTreeSession>, parentId: string | null): BoardNode => {
    const { session } = tree
    const history = parentId ? (dispatchesByChild.get(session.sessionId) ?? []) : []
    const relation = history.at(-1)
    const derived = relation ? deriveBoardStatus(relation) : null
    const dispatches = history.map((entry): BoardDispatch => {
      const state = entry === relation && derived ? derived : deriveBoardStatus(entry)
      return {
        dispatchId: entry.dispatchId,
        // deriveBoardStatus always yields a status; the fallback only satisfies the shared node type.
        status: state.status ?? 'archived',
        dispatchedAt: entry.recordedAt,
        endedAt: state.endedAt
      }
    })
    return {
      id: session.sessionId,
      agent: session.agent,
      session: session.vault,
      parentId,
      dispatchId: relation?.dispatchId ?? null,
      status: derived?.status ?? null,
      circuitBroken: derived?.circuitBroken ?? false,
      failureReason: derived?.failureReason ?? null,
      pendingQuestion: derived?.pendingQuestion ?? null,
      dispatchedAt: relation?.recordedAt ?? null,
      endedAt: derived?.endedAt ?? null,
      dispatches,
      children: tree.children.map((child) => toNode(child, session.sessionId))
    }
  }

  const recentSince = now - ORCHESTRATION_RECENT_WINDOW_MS
  const roots = forest.map((tree): BoardRoot => {
    const node = toNode(tree, null)
    const counts = emptyCounts()
    let descendantCount = 0
    let recent = false
    let lastActivityAt = 0
    walkBoardNode(node, (visited) => {
      lastActivityAt = Math.max(
        lastActivityAt,
        sessionTime(visited.session),
        visited.dispatchedAt ?? 0,
        visited.endedAt ?? 0
      )
      if (visited.parentId === null || visited.status === null) {
        return
      }
      descendantCount++
      counts[visited.status]++
      const history = dispatchesByChild.get(visited.id) ?? []
      if (history.some((relation) => relation.live) || (visited.dispatchedAt ?? 0) >= recentSince) {
        recent = true
      }
    })
    return {
      node,
      group: recent ? 'recent' : 'older',
      descendantCount,
      counts,
      attention: counts.waiting + counts.review + counts.failed,
      lastActivityAt
    }
  })
  return roots.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
}

export type BoardFilter = { query: string; statuses: ReadonlySet<BoardStatus> }

export function isBoardFilterActive(filter: BoardFilter): boolean {
  return filter.query.trim() !== '' || filter.statuses.size > 0
}

export function boardNodeMatches(node: BoardNode, filter: BoardFilter): boolean {
  const query = filter.query.trim().toLowerCase()
  const queryMatches =
    query === '' ||
    [boardNodeTitle(node), node.session?.branch, node.session?.cwd, node.id].some((value) =>
      value?.toLowerCase().includes(query)
    )
  const statusMatches =
    filter.statuses.size === 0 || (node.status !== null && filter.statuses.has(node.status))
  return queryMatches && statusMatches
}
