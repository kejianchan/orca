// Replying to a worker from the board goes through the main session that dispatched it: the board writes a message
// into that session, and the main session answers the worker itself (`orchestration reply`, a follow-up, accepting
// the result). The board never answers in the main session's name, so the orchestration's own rules stay in force.
import type { Translate } from '@/i18n/use-translate'
import type { AgentMessageTarget } from '@/lib/agent-session/messaging/agent-message-target'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../../shared/workspace-layout/terminal-tab-types'
import { ownWorkspaceEntries } from '@/lib/workspace/ownership/own-workspace-entries'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { tildeHome } from './orchestration-board-review-dispatch'
import { boardNodeTitle, type BoardNode } from './orchestration-board-model'

/** Where a board reply is written: the main session's open chat tab or terminal pane. */
export type BoardReplyTarget = {
  kind: 'chat' | 'terminal'
  worktreeId: string
  messageTarget: AgentMessageTarget
}

export type BoardReplyTabs = {
  unifiedTabsByWorktree: Readonly<Record<string, readonly Pick<Tab, 'contentType' | 'entityId'>[]>>
  tabsByWorktree: Readonly<Record<string, readonly Pick<TerminalTab, 'id'>[]>>
}

/** Whether the board offers a reply on the node: its worker waits on an answer or on review, and nothing overrode it. */
export function boardNodeTakesReply(node: BoardNode): boolean {
  return (node.status === 'waiting' || node.status === 'review') && !node.manual && !!node.parentId
}

function chatTarget(tabs: BoardReplyTabs, sessionId: string): BoardReplyTarget | null {
  for (const [worktreeId, list] of ownWorkspaceEntries(tabs.unifiedTabsByWorktree)) {
    if (list.some((tab) => tab.contentType === 'agent-session' && tab.entityId === sessionId)) {
      return {
        kind: 'chat',
        worktreeId,
        messageTarget: { kind: 'structured-session', sessionId }
      }
    }
  }
  return null
}

function terminalTarget(tabs: BoardReplyTabs, paneKey: string): BoardReplyTarget | null {
  const pane = parsePaneKey(paneKey)
  if (!pane) {
    return null
  }
  for (const [worktreeId, list] of ownWorkspaceEntries(tabs.tabsByWorktree)) {
    if (list.some((tab) => tab.id === pane.tabId)) {
      return {
        kind: 'terminal',
        worktreeId,
        messageTarget: { kind: 'terminal', tabId: pane.tabId, leafId: pane.leafId }
      }
    }
  }
  return null
}

/**
 * The open tab of the main session that started the node's dispatch: its chat by the Orca session the dispatch row
 * names (or the one Session History lists for the parent), else its terminal pane. Null when none is open here.
 */
export function resolveBoardReplyTarget(
  node: BoardNode,
  parent: BoardNode | null,
  tabs: BoardReplyTabs
): BoardReplyTarget | null {
  const coordinator = node.latest?.live?.coordinator
  const sessionIds = [
    coordinator?.orcaSessionId,
    parent?.session?.structuredSession?.sessionId
  ].filter((id): id is string => Boolean(id))
  for (const sessionId of new Set(sessionIds)) {
    const target = chatTarget(tabs, sessionId)
    if (target) {
      return target
    }
  }
  return coordinator?.paneKey ? terminalTarget(tabs, coordinator.paneKey) : null
}

export type BoardReplyKind = 'reply' | 'approve'

/** The message the main session receives; its fixed tag and ids let it tell which worker and question it is about. */
export function boardReplyMessage(
  node: BoardNode,
  kind: BoardReplyKind,
  body: string,
  t: Translate,
  homeDir?: string
): string {
  return tildeHome(boardReplyMessageText(node, kind, body, t), homeDir)
}

function boardReplyMessageText(
  node: BoardNode,
  kind: BoardReplyKind,
  body: string,
  t: Translate
): string {
  const title = boardNodeTitle(node)
  const dispatchId = node.dispatchId ?? ''
  const text = body.trim()
  if (kind === 'approve') {
    const head = t(
      'orchestrationBoard.reply.message.approve',
      '[Board review] Worker "{{title}}" (dispatch {{dispatchId}}): approved.',
      { title, dispatchId }
    )
    return text ? `${head}\n${text}` : head
  }
  const questionId = node.latest?.live?.pendingQuestionId
  if (questionId && node.pendingQuestion) {
    return t(
      'orchestrationBoard.reply.message.question',
      '[Board reply] Worker "{{title}}" (dispatch {{dispatchId}}, question {{questionId}}):\n{{body}}\n\nPass this answer to the worker with `orca orchestration reply --id {{questionId}}`.',
      { title, dispatchId, questionId, body: text }
    )
  }
  return t(
    'orchestrationBoard.reply.message.reply',
    '[Board reply] Worker "{{title}}" (dispatch {{dispatchId}}, finished its turn and waits for a reply):\n{{body}}\n\nContinue with this worker accordingly.',
    { title, dispatchId, body: text }
  )
}
