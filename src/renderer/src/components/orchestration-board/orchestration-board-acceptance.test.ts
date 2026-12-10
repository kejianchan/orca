import { describe, expect, it } from 'vitest'
import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'
import type {
  SessionRelationAcceptance,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import {
  boardDispatchHandled,
  boardManualBlock,
  buildOrchestrationBoard,
  deriveBoardStatus
} from './orchestration-board-model'
import { boardAcceptable } from './orchestration-board-derive'
import {
  boardAcceptanceTagLabel,
  boardAcceptanceText,
  boardManualOffer,
  boardOfferLabel
} from './orchestration-board-manual'
import { buildBoardTimeline } from './orchestration-board-timeline'
import { actOnBoardOffer } from './use-orchestration-board-manual-actions'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const t = (_key: string, fallback: string, values?: Record<string, unknown>): string =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))

const accepted: SessionRelationAcceptance = {
  kind: 'accepted',
  awaiting: 'review',
  at: NOW - 5,
  by: 'bot:Starting',
  note: 'ok',
  source: 'cli'
}

const doneItem: SessionRelationItemRef = {
  uid: 'u1',
  number: 1,
  title: 'Item 1',
  status: 'done',
  ownerBotId: 'bot'
}

const rel = (child: string, extra: Partial<SessionRelationView> = {}): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'm' },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

const waitingReview: Partial<SessionRelationView> = {
  live: { status: 'completed', awaiting: 'review', endedAt: NOW - 10 }
}

const facts = (relation: SessionRelationView) => ({
  manual: deriveBoardStatus(relation).manual,
  manualBlock: boardManualBlock(relation),
  acceptance: deriveBoardStatus(relation).acceptance,
  acceptable: boardAcceptable(relation)
})

describe('formal acceptance on the board', () => {
  it('wins over a manual mark and closed items, and reads completed', () => {
    const relation = rel('w', {
      ...waitingReview,
      items: [doneItem],
      manualState: {
        status: 'completed',
        markedAt: NOW - 50,
        source: 'board',
        previous: { status: 'completed', awaiting: 'review' }
      },
      acceptance: accepted
    })
    expect(boardDispatchHandled(relation)).toEqual({ kind: 'accepted', acceptance: accepted })
    expect(deriveBoardStatus(relation)).toMatchObject({
      status: 'completed',
      acceptance: accepted,
      manual: null,
      itemClosure: null
    })
  })

  it('offers Accept, not a manual mark, for a dispatch waiting on review or a reply', () => {
    const review = rel('r', waitingReview)
    expect(boardManualBlock(review)).toBe('awaiting')
    expect(boardManualOffer(facts(review), t)).toEqual({ kind: 'accept', awaiting: 'review' })
    const reply = rel('p', { finalState: { status: 'completed', awaiting: 'reply', endedAt: 1 } })
    const replyOffer = boardManualOffer(facts(reply), t)
    expect(replyOffer).toEqual({ kind: 'accept', awaiting: 'reply' })
    expect(replyOffer.kind !== 'none' && boardOfferLabel(replyOffer, t)).toBe('Mark as answered')
  })

  it('keeps the manual mark for failed or stopped dispatches', () => {
    const failed = rel('f', { live: { status: 'failed', failureReason: 'boom' } })
    expect(boardAcceptable(failed)).toBeNull()
    expect(boardManualOffer(facts(failed), t)).toEqual({ kind: 'mark' })
  })

  it('offers undo once accepted, and tags it apart from Manual', () => {
    const relation = rel('w', { ...waitingReview, acceptance: accepted })
    const offer = boardManualOffer(facts(relation), t)
    expect(offer).toEqual({ kind: 'unaccept', acceptance: accepted })
    expect(offer.kind !== 'none' && boardOfferLabel(offer, t)).toBe('Undo acceptance')
    expect(boardAcceptanceTagLabel(accepted, t)).toMatch(/^Accepted · /)
    expect(boardAcceptanceTagLabel({ ...accepted, kind: 'answered' }, t)).toMatch(/^Answered · /)
    expect(boardAcceptanceText(accepted, t)).toMatch(
      /^Accepted by bot:Starting on .+ \(was: .+\) · ok$/
    )
  })

  it('counts an accepted worker as completed and adds the acceptance to its timeline', () => {
    const [root] = buildOrchestrationBoard(
      [rel('w', { ...waitingReview, acceptance: accepted })],
      [],
      NOW
    )
    const worker = root.node.children[0]
    expect(worker).toMatchObject({ status: 'completed', acceptance: accepted, acceptable: null })
    expect(worker.dispatches[0]).toMatchObject({ acceptance: accepted, acceptable: null })
    const timeline = buildBoardTimeline(worker, root.node, t)
    expect(timeline.at(-1)).toMatchObject({ key: 'acceptance', at: accepted.at })
  })

  it('routes each offer to the matching setter', () => {
    const calls: string[] = []
    const setters = {
      setCompleted: (id: string, on: boolean) => calls.push(`completed:${id}:${on}`),
      setAccepted: (id: string, on: boolean) => calls.push(`accepted:${id}:${on}`)
    }
    actOnBoardOffer(setters, 'd', { kind: 'accept', awaiting: 'review' })
    actOnBoardOffer(setters, 'd', { kind: 'unaccept', acceptance: accepted })
    actOnBoardOffer(setters, 'd', { kind: 'mark' })
    actOnBoardOffer(setters, 'd', { kind: 'unmark' })
    actOnBoardOffer(setters, 'd', { kind: 'blocked', reason: 'x' })
    expect(calls).toEqual([
      'accepted:d:true',
      'accepted:d:false',
      'completed:d:true',
      'completed:d:false'
    ])
  })
})
