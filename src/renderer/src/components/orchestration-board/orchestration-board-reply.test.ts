import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard, type BoardNode } from './orchestration-board-model'
import {
  boardNodeTakesReply,
  boardReplyMessage,
  resolveBoardReplyTarget,
  type BoardReplyTabs
} from './orchestration-board-reply'

const NOW = Date.UTC(2026, 11, 10, 12)
const LEAF = '11111111-1111-4111-8111-111111111111'
const t = (_key: string, fallback: string, options?: Record<string, unknown>): string =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''))

function chatSession(sessionId: string, structuredId: string): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    id: `row-${sessionId}`,
    sessionId,
    title: sessionId === 'w' ? 'Fix login' : 'Main',
    agent: 'claude',
    structuredSession: { sessionId: structuredId, workspaceId: 'wt-home' }
  } as AiVaultSession
}

function board(
  live: NonNullable<SessionRelationView['live']>,
  extra: Partial<SessionRelationView> = {},
  sessions: AiVaultSession[] = []
): { node: BoardNode; parent: BoardNode } {
  const [root] = buildOrchestrationBoard(
    [
      {
        parent: { agent: 'claude', sessionId: 'm' },
        child: { agent: 'codex', sessionId: 'w' },
        dispatchId: 'ctx_1',
        recordedAt: NOW,
        live,
        ...extra
      }
    ],
    sessions,
    NOW
  )
  return { node: root.node.children[0], parent: root.node }
}

const NO_TABS: BoardReplyTabs = { unifiedTabsByWorktree: {}, tabsByWorktree: {} }

describe('boardNodeTakesReply', () => {
  it('offers a reply only while the worker waits on an answer or a review', () => {
    expect(boardNodeTakesReply(board({ status: 'dispatched', pendingQuestion: 'q' }).node)).toBe(
      true
    )
    expect(boardNodeTakesReply(board({ status: 'completed', awaiting: 'review' }).node)).toBe(true)
    expect(boardNodeTakesReply(board({ status: 'completed', awaiting: 'reply' }).node)).toBe(true)
    expect(boardNodeTakesReply(board({ status: 'dispatched' }).node)).toBe(false)
    expect(boardNodeTakesReply(board({ status: 'completed' }).node)).toBe(false)
    const marked = board(
      { status: 'completed', awaiting: 'review' },
      {
        manualState: {
          status: 'completed',
          markedAt: NOW,
          source: 'board',
          previous: { status: 'completed', awaiting: 'review' }
        }
      }
    ).node
    expect(boardNodeTakesReply(marked)).toBe(false)
    expect(boardNodeTakesReply(board({ status: 'dispatched' }).parent)).toBe(false)
  })
})

describe('resolveBoardReplyTarget', () => {
  const chatTab = (worktreeId: string, sessionId: string): BoardReplyTabs => ({
    unifiedTabsByWorktree: {
      [worktreeId]: [{ contentType: 'agent-session', entityId: sessionId }]
    },
    tabsByWorktree: {}
  })

  it("finds the main session's open chat by the Orca session the dispatch names", () => {
    const { node, parent } = board({
      status: 'completed',
      awaiting: 'review',
      coordinator: { orcaSessionId: 'orca-main', paneKey: null }
    })
    expect(resolveBoardReplyTarget(node, parent, chatTab('wt-1', 'orca-main'))).toEqual({
      kind: 'chat',
      worktreeId: 'wt-1',
      messageTarget: { kind: 'structured-session', sessionId: 'orca-main' }
    })
    expect(resolveBoardReplyTarget(node, parent, chatTab('wt-1', 'someone-else'))).toBeNull()
  })

  it('falls back to the chat Session History lists for the parent', () => {
    const { node, parent } = board({ status: 'completed', awaiting: 'review' }, {}, [
      chatSession('m', 'orca-from-history')
    ])
    expect(
      resolveBoardReplyTarget(node, parent, chatTab('wt-2', 'orca-from-history'))
    ).toMatchObject({ kind: 'chat', worktreeId: 'wt-2' })
  })

  it("finds a terminal main session's pane, and nothing when its tab is closed", () => {
    const { node, parent } = board({
      status: 'dispatched',
      pendingQuestion: 'q',
      coordinator: { orcaSessionId: null, paneKey: `tab-main:${LEAF}` }
    })
    const tabs: BoardReplyTabs = {
      unifiedTabsByWorktree: {},
      tabsByWorktree: { 'wt-3': [{ id: 'tab-other' }, { id: 'tab-main' }] }
    }
    expect(resolveBoardReplyTarget(node, parent, tabs)).toEqual({
      kind: 'terminal',
      worktreeId: 'wt-3',
      messageTarget: { kind: 'terminal', tabId: 'tab-main', leafId: LEAF }
    })
    expect(resolveBoardReplyTarget(node, parent, NO_TABS)).toBeNull()
  })
})

describe('boardReplyMessage', () => {
  const sessions = [chatSession('w', 'orca-w')]

  it('names the worker, dispatch and question, and tells the main session how to answer', () => {
    const { node } = board(
      { status: 'dispatched', pendingQuestion: 'Which year?', pendingQuestionId: 'msg_9' },
      {},
      sessions
    )
    expect(boardReplyMessage(node, 'reply', '  2026  ', t)).toBe(
      '[Board reply] Worker "Fix login" (dispatch ctx_1, question msg_9):\n2026\n\nPass this answer to the worker with `orca orchestration reply --id msg_9`.'
    )
  })

  it('replies to a worker that finished its turn without a question', () => {
    const { node } = board({ status: 'completed', awaiting: 'reply' }, {}, sessions)
    expect(boardReplyMessage(node, 'reply', 'Go on', t)).toContain(
      '(dispatch ctx_1, finished its turn and waits for a reply):\nGo on'
    )
  })

  it('approves, with an optional note', () => {
    const { node } = board({ status: 'completed', awaiting: 'review' }, {}, sessions)
    expect(boardReplyMessage(node, 'approve', '', t)).toBe(
      '[Board review] Worker "Fix login" (dispatch ctx_1): approved.'
    )
    expect(boardReplyMessage(node, 'approve', 'Ship it', t)).toBe(
      '[Board review] Worker "Fix login" (dispatch ctx_1): approved.\nShip it'
    )
  })
})
