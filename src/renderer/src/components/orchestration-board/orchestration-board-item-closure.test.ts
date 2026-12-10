import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import {
  boardDispatchHandled,
  boardItemsClosedOutcome,
  boardManualBlock,
  boardNodeMatches,
  buildOrchestrationBoard,
  deriveBoardStatus
} from './orchestration-board-model'
import { boardAcceptable } from './orchestration-board-derive'
import { isBoardRootAllSettled, isBoardSubtreeSettled } from './orchestration-board-fold'
import { boardManualOffer } from './orchestration-board-manual'
import { boardNodeTakesReply } from './orchestration-board-reply'
import { buildBoardTimeline } from './orchestration-board-timeline'
import { boardItemClosureTagLabel, boardItemClosureText } from './orchestration-board-item-closure'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const t = (_key: string, fallback: string, values?: Record<string, unknown>): string =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))

const item = (number: number, status: BotItemStatus): SessionRelationItemRef => ({
  uid: `uid-${number}`,
  number,
  title: `Item ${number}`,
  status,
  ownerBotId: 'bot-starting'
})

const rel = (child: string, extra: Partial<SessionRelationView> = {}): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'm' },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

const review = (items: SessionRelationItemRef[]): Partial<SessionRelationView> => ({
  finalState: { status: 'completed', awaiting: 'review', endedAt: NOW - 10 },
  items
})

function session(sessionId: string): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return { id: `row-${sessionId}`, sessionId, title: sessionId, agent: 'claude' } as AiVaultSession
}

describe('boardItemsClosedOutcome', () => {
  it('needs every linked item closed, and names how they closed', () => {
    expect(boardItemsClosedOutcome(undefined)).toBeNull()
    expect(boardItemsClosedOutcome([])).toBeNull()
    expect(boardItemsClosedOutcome([item(1, 'done')])).toBe('done')
    expect(boardItemsClosedOutcome([item(1, 'canceled')])).toBe('canceled')
    expect(boardItemsClosedOutcome([item(1, 'done'), item(2, 'done')])).toBe('done')
    expect(boardItemsClosedOutcome([item(1, 'done'), item(2, 'canceled')])).toBe('closed')
    for (const open of ['planned', 'working', 'waiting', 'needs_you'] as const) {
      expect(boardItemsClosedOutcome([item(1, 'done'), item(2, open)])).toBeNull()
    }
  })
})

describe('closed linked items', () => {
  it('reads a dispatch waiting on review or a reply as completed once its items are done or canceled', () => {
    expect(deriveBoardStatus(rel('w', review([item(13, 'done')])))).toMatchObject({
      status: 'completed',
      manual: null,
      itemClosure: { outcome: 'done', previous: 'review' },
      endedAt: NOW - 10
    })
    expect(
      deriveBoardStatus(
        rel('w', {
          live: { status: 'completed', awaiting: 'reply', endedAt: 7 },
          items: [item(4, 'canceled')]
        })
      )
    ).toMatchObject({
      status: 'completed',
      itemClosure: { outcome: 'canceled', previous: 'waiting' },
      endedAt: 7
    })
  })

  it('keeps the waiting state while any linked item is open, or with no linked item', () => {
    expect(
      deriveBoardStatus(rel('w', review([item(1, 'done'), item(2, 'working')])))
    ).toMatchObject({ status: 'review', itemClosure: null })
    expect(deriveBoardStatus(rel('w', review([])))).toMatchObject({
      status: 'review',
      itemClosure: null
    })
  })

  it('leaves every other state alone', () => {
    const done = [item(1, 'done')]
    // An open question is `waiting` too, but the dispatch is still running.
    expect(
      deriveBoardStatus(
        rel('w', { live: { status: 'dispatched', pendingQuestion: 'Which?' }, items: done })
      )
    ).toMatchObject({ status: 'waiting', itemClosure: null, pendingQuestion: 'Which?' })
    expect(
      deriveBoardStatus(rel('w', { live: { status: 'dispatched' }, items: done })).status
    ).toBe('running')
    expect(
      deriveBoardStatus(
        rel('w', {
          finalState: { status: 'failed', failureReason: 'tests failed', endedAt: 1 },
          items: done
        })
      )
    ).toMatchObject({ status: 'failed', itemClosure: null })
    expect(
      deriveBoardStatus(
        rel('w', {
          finalState: { status: 'failed', failureReason: 'stopped', endedAt: 1 },
          items: done
        })
      ).status
    ).toBe('stopped')
    expect(
      deriveBoardStatus(rel('w', { finalState: { status: 'completed', endedAt: 1 }, items: done }))
    ).toMatchObject({ status: 'completed', itemClosure: null })
    // The live row wins: still running even though the kept record waits on review.
    expect(
      deriveBoardStatus(
        rel('w', {
          live: { status: 'dispatched' },
          finalState: { status: 'completed', awaiting: 'review', endedAt: 1 },
          items: done
        })
      ).status
    ).toBe('running')
  })

  it('lets a manual mark win over closed items', () => {
    const relation = rel('w', {
      ...review([item(1, 'done')]),
      manualState: {
        status: 'completed',
        markedAt: NOW,
        source: 'board',
        previous: { status: 'completed', awaiting: 'review' }
      }
    })
    expect(boardDispatchHandled(relation)).toMatchObject({ kind: 'manual' })
    expect(deriveBoardStatus(relation)).toMatchObject({
      status: 'completed',
      manual: { markedAt: NOW },
      itemClosure: null
    })
    // A mark made before Accept existed can still be undone; a new one is not offered for a waiting dispatch.
    expect(boardManualBlock(relation)).toBe('awaiting')
    const facts = {
      manual: deriveBoardStatus(relation).manual,
      manualBlock: boardManualBlock(relation),
      acceptance: null,
      acceptable: boardAcceptable(relation)
    }
    expect(boardManualOffer(facts, t)).toEqual({ kind: 'unmark' })
  })

  it('offers no manual mark, only Accept, on a dispatch closed items already show as completed', () => {
    const relation = rel('w', review([item(1, 'done')]))
    expect(boardDispatchHandled(relation)).toEqual({
      kind: 'item',
      closure: { outcome: 'done', previous: 'review' }
    })
    expect(boardManualBlock(relation)).toBe('completed')
    const facts = {
      manual: null,
      manualBlock: boardManualBlock(relation),
      acceptance: null,
      acceptable: boardAcceptable(relation)
    }
    expect(boardManualOffer(facts, t)).toEqual({ kind: 'accept', awaiting: 'review' })
  })
})

describe('closed linked items on the board', () => {
  const relations = [
    rel('closed', review([item(13, 'done')])),
    rel('open', review([item(14, 'working')])),
    rel('canceled', {
      finalState: { status: 'completed', awaiting: 'reply', endedAt: NOW - 5 },
      items: [item(15, 'canceled')]
    })
  ]
  const [root] = buildOrchestrationBoard(
    relations,
    ['m', 'closed', 'open', 'canceled'].map(session),
    NOW
  )
  const node = (id: string) => root.node.children.find((child) => child.id === id)!

  it('moves counts and attention, and folds the node with the completed ones', () => {
    expect(root.counts).toMatchObject({ completed: 2, review: 1, waiting: 0 })
    expect(root.attention).toBe(1)
    expect(node('closed')).toMatchObject({
      status: 'completed',
      itemClosure: { outcome: 'done', previous: 'review' },
      manual: null,
      manualBlock: 'completed'
    })
    expect(node('closed').dispatches[0]).toMatchObject({
      status: 'completed',
      itemClosure: { outcome: 'done' },
      manualBlock: 'completed'
    })
    expect(isBoardSubtreeSettled(node('closed'))).toBe(true)
    expect(isBoardSubtreeSettled(node('open'))).toBe(false)
    expect(isBoardRootAllSettled(root)).toBe(false)
    expect(boardNodeTakesReply(node('closed'))).toBe(false)
    expect(boardNodeTakesReply(node('open'))).toBe(true)
  })

  it('filters by the shown status', () => {
    const completed = { query: '', statuses: new Set(['completed'] as const) }
    const reviewOnly = { query: '', statuses: new Set(['review'] as const) }
    expect(boardNodeMatches(node('closed'), completed)).toBe(true)
    expect(boardNodeMatches(node('closed'), reviewOnly)).toBe(false)
    expect(boardNodeMatches(node('open'), reviewOnly)).toBe(true)
  })

  it('tells why in the tag and the timeline, apart from a manual mark', () => {
    expect(boardItemClosureTagLabel(node('closed').itemClosure!, t)).toBe('Item done')
    expect(boardItemClosureTagLabel(node('canceled').itemClosure!, t)).toBe('Item canceled')
    expect(boardItemClosureText(node('closed').itemClosure!, t)).toBe(
      'Shown as completed because the linked item is done (was: Waiting for review)'
    )
    const timeline = buildBoardTimeline(node('closed'), root.node, t)
    expect(timeline.map((entry) => entry.key)).toEqual(['dispatched', 'review', 'itemClosure'])
    expect(timeline.at(-1)?.text).toBe(
      'Shown as completed because the linked item is done (was: Waiting for review)'
    )
    expect(buildBoardTimeline(node('canceled'), root.node, t).map((entry) => entry.key)).toEqual([
      'dispatched',
      'awaitingReply',
      'itemClosure'
    ])
  })
})
