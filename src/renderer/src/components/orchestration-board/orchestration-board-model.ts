import {
  aiVaultAgentLabel,
  isAiVaultAgent,
  type AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  SessionRelationEnd,
  SessionRelationHelperDecision,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import type { SessionHookBlock } from '../../../../shared/session-relations/session-hook-block'
import type { Bot } from '../../../../shared/bot-types'
import { resolveWorkspaceAgent } from '../../../../shared/bots/workspace-agent-resolution'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { indexSessions, sessionTime } from './orchestration-board-session-index'
import { buildRelationForest, type RelationTreeNode } from './session-relation-tree'
import {
  boardCoordinatorChats,
  type BoardCoordinatorChat
} from './orchestration-board-coordinator-chat'
import {
  boardAcceptFacts,
  boardManualBlock,
  deriveBoardStatus,
  type BoardAcceptFacts,
  type BoardItemClosure,
  type BoardManualBlock,
  type BoardManualMark
} from './orchestration-board-derive'
import {
  createBoardParentSettlement,
  type BoardInheritedAcceptance
} from './orchestration-board-parent-settlement'
import {
  boardHelperDecisions,
  boardNodeNeedsAttention,
  boardOpenReview
} from './orchestration-board-delivery-review'
import { boardNodeTitle } from './orchestration-board-node-title'

export type { BoardInheritedAcceptance } from './orchestration-board-parent-settlement'

export {
  boardDispatchHandled,
  boardItemsClosedOutcome,
  boardManualBlock,
  boardManualPreviousStatus,
  deriveBoardStatus,
  type BoardDispatchHandled,
  type BoardItemClosure,
  type BoardManualBlock,
  type BoardManualMark
} from './orchestration-board-derive'

/** Roots whose records are all older than this, and have no live dispatch left, read as archive-only. */
export const ORCHESTRATION_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * What the board can tell about a worker's latest dispatch. `running` merges the dispatch states "dispatched" and
 * "running": the dispatch row has no separate signal for the worker having started, so they cannot be told apart.
 * `waiting` is an open question or a finished report that waits on a user answer; `review` is a finished report that
 * waits on the user accepting the result. `handed_on` is a finished report whose work a follow-up dispatch took over,
 * so it waits for nobody. `stopped` is a dispatch the main session stopped or abandoned on purpose. `reported` is a
 * sub-session's finished report its parent session now answers for. `closed` is a report whose linked items are all
 * closed with no acceptance record.
 */
export type BoardStatus =
  | 'pending'
  | 'running'
  | 'waiting'
  | 'review'
  | 'reported'
  | 'handed_on'
  | 'completed'
  | 'closed'
  | 'stopped'
  | 'failed'
  | 'archived'

export { BOARD_FILTER_STATUSES, BOARD_STATUSES } from './orchestration-board-status'
export {
  boardNodeMatches,
  isBoardFilterActive,
  type BoardFilter
} from './orchestration-board-filter'
export { boardNodeTitle }

/** One dispatch the parent sent to this conversation; a worker can be dispatched again for follow-ups. */
export type BoardDispatch = {
  dispatchId: string
  status: BoardStatus
  dispatchedAt: number
  endedAt: number | null
  manual: BoardManualMark | null
  itemClosure: BoardItemClosure | null
  manualBlock: BoardManualBlock
  inherited: BoardInheritedAcceptance | null
  orphaned: boolean
  /** What the follow-up said about this delivery without accepting it; absent once accepted. */
  reviewDecision?: SessionRelationView['reviewDecision']
} & BoardAcceptFacts

export type BoardNode = {
  /** The provider's session id, the key relation records use. */
  id: string
  agent: string
  /** Absent when Session History no longer lists the conversation. */
  session: AiVaultSession | null
  /** Stands in for a conversation named by the automatic follow-up title; from its newest dispatch that has one. */
  autoFollowUpTitle: string | null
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
  /** Set when the latest dispatch was marked completed by hand; status then reads completed. */
  manual: BoardManualMark | null
  /** Set when the latest dispatch's linked items are all closed and nothing else handled it; status then reads closed. */
  itemClosure: BoardItemClosure | null
  /** Set when the parent session's acceptance completed the latest dispatch. */
  inherited: BoardInheritedAcceptance | null
  /** The latest dispatch needs the user because its parent session ended and nobody took over. */
  orphaned: boolean
  /** A dispatch of this conversation that a follow-up continued before the owner said anything. */
  openReview: string | null
  /** Open decisions of the helpers under the latest dispatch. */
  helperDecisions: SessionRelationHelperDecision[]
  /** How many of them need the owner now: the latest dispatch delivered and left them open. */
  pendingHelperCount: number
  /** Whether the latest dispatch can be marked completed; null for a root too, which has no dispatch. */
  manualBlock: BoardManualBlock
  /** A hook blocked an input of this session and nobody has dismissed it; roots and coordinators can carry one too. */
  hookBlock: SessionHookBlock | null
  /** Every dispatch from the parent, oldest first; empty for a root. */
  dispatches: BoardDispatch[]
  /** The latest dispatch's record as read, with its worker status, linked items and main session; null for a root. */
  latest: SessionRelationView | null
  /** The Orca chat this conversation dispatched from, when it was a chat; null for a terminal CLI or a worker-only node. */
  coordinatorChat: BoardCoordinatorChat | null
  children: BoardNode[]
} & BoardAcceptFacts

export type BoardRootGroup = 'recent' | 'older'

export type BoardRoot = {
  node: BoardNode
  group: BoardRootGroup
  descendantCount: number
  counts: Record<BoardStatus, number>
  /** Workers with something for a person to look at (`boardNodeNeedsAttention`). A stopped worker is not one. */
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
    reported: 0,
    handed_on: 0,
    completed: 0,
    closed: 0,
    stopped: 0,
    failed: 0,
    archived: 0
  }
}

export function boardAgentLabel(agent: string): string {
  return isAiVaultAgent(agent) ? aiVaultAgentLabel(agent) : agent
}

/**
 * The bot whose chat this conversation is, by the chat's workspace: a bot's chats live in its home folder workspace.
 * Null when neither Session History nor its records name a chat workspace (a terminal CLI), or no bot owns that home.
 */
export function boardNodeBot(node: BoardNode, bots: readonly Bot[]): Bot | null {
  // After /clear Session History no longer ties the old conversation to its chat; the recorded workspace still does.
  const workspaceId =
    node.session?.structuredSession?.workspaceId ?? node.coordinatorChat?.workspaceId ?? null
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

const NO_HOOK_BLOCKS: ReadonlyMap<string, SessionHookBlock> = new Map()

/** Main→worker trees for every conversation the relation records name; a recorded id Session History lacks still gets a node. */
export function buildOrchestrationBoard(
  relations: readonly SessionRelationView[],
  sessions: readonly AiVaultSession[],
  now: number,
  hookBlocks: ReadonlyMap<string, SessionHookBlock> = NO_HOOK_BLOCKS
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
  const settleWithParent = createBoardParentSettlement(ordered)
  const coordinatorChats = boardCoordinatorChats(ordered, vaultBySessionId, sessions)
  const forest = buildRelationForest(treeSessions, treeSessions, ordered, {
    includeAncestors: false
  })

  const toNode = (tree: RelationTreeNode<BoardTreeSession>, parentId: string | null): BoardNode => {
    const { session } = tree
    const history = parentId ? (dispatchesByChild.get(session.sessionId) ?? []) : []
    const relation = history.at(-1)
    const derived = relation ? deriveBoardStatus(relation, settleWithParent) : null
    const dispatches = history.map((entry): BoardDispatch => {
      const state =
        entry === relation && derived ? derived : deriveBoardStatus(entry, settleWithParent)
      return {
        dispatchId: entry.dispatchId,
        status: state.status,
        dispatchedAt: entry.recordedAt,
        endedAt: state.endedAt,
        manual: state.manual,
        itemClosure: state.itemClosure,
        manualBlock: boardManualBlock(entry),
        inherited: state.inherited,
        orphaned: state.orphaned,
        reviewDecision: entry.acceptance ? undefined : entry.reviewDecision,
        ...boardAcceptFacts(entry, state)
      }
    })
    return {
      id: session.sessionId,
      agent: session.agent,
      session: session.vault,
      autoFollowUpTitle:
        history.findLast((entry) => entry.autoFollowUpTitle)?.autoFollowUpTitle ?? null,
      parentId,
      dispatchId: relation?.dispatchId ?? null,
      status: derived?.status ?? null,
      circuitBroken: derived?.circuitBroken ?? false,
      failureReason: derived?.failureReason ?? null,
      pendingQuestion: derived?.pendingQuestion ?? null,
      dispatchedAt: relation?.recordedAt ?? null,
      endedAt: derived?.endedAt ?? null,
      manual: derived?.manual ?? null,
      itemClosure: derived?.itemClosure ?? null,
      inherited: derived?.inherited ?? null,
      orphaned: derived?.orphaned ?? false,
      openReview: boardOpenReview(dispatches, history),
      ...boardHelperDecisions(history),
      manualBlock: relation ? boardManualBlock(relation) : null,
      ...boardAcceptFacts(relation, derived),
      hookBlock: hookBlocks.get(session.sessionId) ?? relation?.hookBlock ?? null,
      dispatches,
      latest: relation ?? null,
      coordinatorChat: coordinatorChats.get(session.sessionId) ?? null,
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
    let attention = 0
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
      attention += boardNodeNeedsAttention(visited) ? 1 : 0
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
      attention,
      lastActivityAt
    }
  })
  return roots.sort((a, b) => b.lastActivityAt - a.lastActivityAt)
}
