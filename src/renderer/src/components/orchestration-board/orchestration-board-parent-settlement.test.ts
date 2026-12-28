import { describe, expect, it } from 'vitest'
import type {
  SessionRelationLiveState,
  SessionRelationView
} from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard, walkBoardNode, type BoardNode } from './orchestration-board-model'
import { createBoardParentSettlement } from './orchestration-board-parent-settlement'

function rel(
  dispatchId: string,
  parent: string,
  child: string,
  live: SessionRelationLiveState,
  over: Partial<SessionRelationView> = {}
): SessionRelationView {
  return {
    parent: { agent: 'claude', sessionId: parent },
    child: { agent: 'claude', sessionId: child },
    dispatchId,
    recordedAt: 1,
    live,
    ...over
  }
}

const running: SessionRelationLiveState = { status: 'dispatched' }
const review = (endedAt: number): SessionRelationLiveState => ({
  status: 'completed',
  awaiting: 'review',
  endedAt
})
const stopped: SessionRelationLiveState = {
  status: 'failed',
  failureReason: 'stopped',
  endedAt: 30
}
const accepted: Partial<SessionRelationView> = {
  acceptance: { kind: 'accepted', awaiting: 'review', at: 90, by: 'board', source: 'board' }
}

function nodes(relations: SessionRelationView[]): Map<string, BoardNode> {
  const byDispatch = new Map<string, BoardNode>()
  for (const root of buildOrchestrationBoard(relations, [], 100)) {
    walkBoardNode(root.node, (node) => byDispatch.set(node.dispatchId ?? node.id, node))
  }
  return byDispatch
}

const child = rel('c', 'P', 'C', review(20))
const childWith = (...parents: SessionRelationView[]): BoardNode | undefined =>
  nodes([...parents, child]).get('c')

describe('a sub-session settling with its parent session', () => {
  it('completes with the parent acceptance, naming the parent dispatch', () => {
    expect(childWith(rel('p', 'M', 'P', review(30), accepted))).toMatchObject({
      status: 'completed',
      acceptance: null,
      inherited: { parentDispatchId: 'p', parentSessionId: 'P', acceptance: { at: 90 } }
    })
  })

  it('reads reported while the parent works or has delivered, orphaned otherwise', () => {
    expect(childWith(rel('p', 'M', 'P', running))?.status).toBe('reported')
    expect(childWith(rel('p', 'M', 'P', review(20)))?.status).toBe('reported')
    for (const parent of [review(19), stopped]) {
      expect(childWith(rel('p', 'M', 'P', parent))).toMatchObject({
        status: 'review',
        orphaned: true
      })
    }
  })

  it('leaves a main session dispatch alone', () => {
    expect(nodes([child]).get('c')).toMatchObject({ status: 'review', orphaned: false })
  })

  it('follows a follow-up into another session', () => {
    const first = rel('p', 'M', 'P', { ...review(15), followUpDispatchId: 'q' })
    expect(childWith(first, rel('q', 'M', 'Q', review(30), accepted))?.status).toBe('completed')
    expect(childWith(first, rel('q', 'M', 'Q', stopped))?.status).toBe('review')
  })

  it('carries an acceptance down three levels', () => {
    const board = nodes([
      rel('p', 'M', 'P', review(40), accepted),
      rel('c', 'P', 'C', review(30)),
      rel('g', 'C', 'G', review(20))
    ])
    expect(board.get('g')).toMatchObject({
      status: 'completed',
      inherited: { parentDispatchId: 'c', parentSessionId: 'C' }
    })
  })

  it('treats dispatch loops as taken over by nobody', () => {
    const loop = nodes([
      rel('b1', 'M', 'B', review(2)),
      rel('c', 'B', 'C', review(20)),
      rel('b2', 'C', 'B', review(20))
    ])
    expect(loop.get('c')).toMatchObject({ status: 'review', orphaned: true })
    const own = rel('a2', 'A', 'A', review(20))
    const settle = createBoardParentSettlement([rel('a1', 'M', 'A', running), own])
    expect(settle(own)).toEqual({ kind: 'orphaned' })
  })

  it('ends on follow-ups that point at each other', () => {
    const board = childWith(
      rel('p', 'M', 'P', { ...review(5), followUpDispatchId: 'q' }),
      rel('q', 'M', 'Q', { ...review(8), followUpDispatchId: 'p' })
    )
    expect(board).toMatchObject({ status: 'review', orphaned: true })
  })

  it('settles a long chain of thousands of levels', () => {
    const depth = 3000
    const relations = Array.from({ length: depth }, (_, level) =>
      rel(`d${level}`, level === 0 ? 'M' : `s${level - 1}`, `s${level}`, review(depth - level))
    )
    relations[0] = { ...relations[0], ...accepted }
    // Why not the board: its tree layout is not what is measured here.
    const settle = createBoardParentSettlement(relations)
    expect(settle(relations[depth - 1])).toMatchObject({ kind: 'accepted' })
  })
})
