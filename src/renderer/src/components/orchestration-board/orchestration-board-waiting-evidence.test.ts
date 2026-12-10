import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'
import type {
  SessionRelationAcceptance,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import {
  BOARD_FILTER_STATUSES,
  boardManualBlock,
  boardNodeMatches,
  buildOrchestrationBoard,
  deriveBoardStatus
} from './orchestration-board-model'
import { boardAcceptable } from './orchestration-board-derive'
import { boardStatusLabel } from './orchestration-board-status'
import { buildBoardTimeline } from './orchestration-board-timeline'
import { isBoardRootAllSettled } from './orchestration-board-fold'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const t = (key: string): string => key

const rel = (child: string, extra: Partial<SessionRelationView> = {}): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'm' },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

function session(sessionId: string): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return { id: `row-${sessionId}`, sessionId, title: sessionId, agent: 'claude' } as AiVaultSession
}

const doneItem: SessionRelationItemRef = {
  uid: 'u1',
  number: 1,
  title: 'Item 1',
  status: 'done',
  ownerBotId: 'bot'
}

describe('what a finished dispatch waits on', () => {
  it('reads an unanswered question over what the worker declared', () => {
    expect(
      deriveBoardStatus(
        rel('q', {
          live: {
            status: 'completed',
            awaiting: 'review',
            pendingQuestion: 'Which year?',
            pendingQuestionId: 'msg_1',
            endedAt: NOW - 10
          }
        })
      )
    ).toMatchObject({ status: 'waiting', pendingQuestion: 'Which year?' })
    expect(
      deriveBoardStatus(
        rel('q', {
          live: { status: 'completed', awaiting: 'reply', pendingQuestion: 'Which year?' }
        })
      ).status
    ).toBe('waiting')
    // A question nobody answered, on a report that declared nothing at all.
    expect(
      deriveBoardStatus(rel('q', { live: { status: 'completed', pendingQuestion: 'Which year?' } }))
        .status
    ).toBe('waiting')
  })

  it('keeps what the worker declared when nothing else says otherwise', () => {
    expect(
      deriveBoardStatus(rel('r', { live: { status: 'completed', awaiting: 'review' } })).status
    ).toBe('review')
    expect(
      deriveBoardStatus(rel('p', { live: { status: 'completed', awaiting: 'reply' } })).status
    ).toBe('waiting')
    expect(deriveBoardStatus(rel('d', { live: { status: 'completed' } })).status).toBe('completed')
  })

  it('reads a dispatch whose work a follow-up took over as handed on', () => {
    expect(
      deriveBoardStatus(
        rel('h', {
          live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' }
        })
      ).status
    ).toBe('handed_on')
    expect(
      deriveBoardStatus(
        rel('h', {
          live: { status: 'completed', awaiting: 'reply', followUpDispatchId: 'ctx_next' }
        })
      ).status
    ).toBe('handed_on')
    // A dispatch that waited for nobody stays completed: a follow-up changes nothing for it.
    expect(
      deriveBoardStatus(rel('h', { live: { status: 'completed', followUpDispatchId: 'ctx_next' } }))
        .status
    ).toBe('completed')
    // A dispatch that failed is a failure, whatever came after it.
    expect(
      deriveBoardStatus(
        rel('h', {
          live: { status: 'failed', failureReason: 'boom', followUpDispatchId: 'ctx_next' }
        })
      ).status
    ).toBe('failed')
  })

  it('keeps an unanswered question ahead of the hand-over', () => {
    expect(
      deriveBoardStatus(
        rel('h', {
          live: {
            status: 'completed',
            awaiting: 'review',
            pendingQuestion: 'Which year?',
            followUpDispatchId: 'ctx_next'
          }
        })
      ).status
    ).toBe('waiting')
  })

  it('reads a retired dispatch from its kept final state', () => {
    expect(
      deriveBoardStatus(
        rel('f', { finalState: { status: 'completed', awaiting: 'review', endedAt: 5 } })
      ).status
    ).toBe('review')
  })

  it('reads a retired dispatch as handed on when the record names the follow-up', () => {
    expect(
      deriveBoardStatus(
        rel('f', {
          finalState: { status: 'completed', awaiting: 'review', endedAt: 5 },
          followUpDispatchId: 'ctx_next'
        })
      ).status
    ).toBe('handed_on')
    // A dispatch that waited for nobody stays completed.
    expect(
      deriveBoardStatus(
        rel('f', {
          finalState: { status: 'completed', endedAt: 5 },
          followUpDispatchId: 'ctx_next'
        })
      ).status
    ).toBe('completed')
  })

  it('keeps an explicit acceptance ahead of the hand-over', () => {
    const acceptance: SessionRelationAcceptance = {
      kind: 'accepted',
      awaiting: 'review',
      at: NOW - 5,
      by: 'bot:Starting',
      source: 'cli'
    }
    expect(
      deriveBoardStatus(
        rel('f', {
          finalState: { status: 'completed', awaiting: 'review', endedAt: 5 },
          followUpDispatchId: 'ctx_next',
          acceptance
        })
      )
    ).toMatchObject({ status: 'completed', acceptance })
  })

  it('lets closed linked items read a handed-on dispatch completed, as any other', () => {
    const relation = rel('h', {
      live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' },
      items: [doneItem]
    })
    expect(deriveBoardStatus(relation)).toMatchObject({
      status: 'completed',
      itemClosure: { outcome: 'done', previous: 'review' }
    })
  })

  it('still offers Accept for a handed-on dispatch, so a person can close it', () => {
    const relation = rel('h', {
      live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' }
    })
    expect(boardAcceptable(relation)).toBe('review')
    expect(boardManualBlock(relation)).toBe('awaiting')
  })
})

describe('a handed-on dispatch on the board', () => {
  it('counts outside waiting and review, and outside what needs attention', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('r', { live: { status: 'completed', awaiting: 'review' } }),
        rel('h', {
          live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' }
        }),
        rel('d', { live: { status: 'completed' } })
      ],
      [session('m')],
      NOW
    )
    expect(root.counts).toMatchObject({ review: 1, handed_on: 1, completed: 1, waiting: 0 })
    expect(root.attention).toBe(1)
  })

  it('reads a main session whose workers are all handed on as settled', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('h', {
          live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' }
        })
      ],
      [session('m')],
      NOW
    )
    expect(isBoardRootAllSettled(root)).toBe(true)
  })

  it('filters on it and names it', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('h', {
          live: { status: 'completed', awaiting: 'review', followUpDispatchId: 'ctx_next' }
        })
      ],
      [session('m')],
      NOW
    )
    expect(BOARD_FILTER_STATUSES).toContain('handed_on')
    const handedOn = root.node.children[0]
    expect(
      boardNodeMatches(handedOn, { query: '', statuses: new Set(['handed_on' as const]) })
    ).toBe(true)
    expect(boardStatusLabel('handed_on', t)).toBe('orchestrationBoard.status.handedOn')
  })

  it('says on the timeline that a follow-up took the work over', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('h', {
          live: {
            status: 'completed',
            awaiting: 'review',
            followUpDispatchId: 'ctx_next',
            endedAt: NOW
          }
        })
      ],
      [session('m')],
      NOW
    )
    const handedOn = root.node.children[0]
    expect(buildBoardTimeline(handedOn, root.node, t).map((entry) => entry.key)).toEqual([
      'dispatched',
      'handedOn'
    ])
  })
})
