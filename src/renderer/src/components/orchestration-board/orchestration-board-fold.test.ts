import { describe, expect, it } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard, walkBoardNode, type BoardNode } from './orchestration-board-model'
import {
  boardFoldStacks,
  isBoardFoldActive,
  isBoardRootAllSettled,
  isBoardSubtreeSettled
} from './orchestration-board-fold'
import { BOARD_NODE_WIDTH, layoutBoardTree } from './orchestration-board-layout'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const NONE: ReadonlySet<string> = new Set()

type Live = NonNullable<SessionRelationView['live']>
const DONE: Live = { status: 'completed' }
const STOPPED: Live = { status: 'failed', failureReason: 'stopped' }
const RUNNING: Live = { status: 'dispatched' }
const FAILED: Live = { status: 'failed', failureReason: 'boom' }

const rel = (parent: string, child: string, live?: Live): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...(live ? { live } : {})
})

function board(relations: SessionRelationView[]) {
  const [root] = buildOrchestrationBoard(relations, [], NOW)
  const byId = new Map<string, BoardNode>()
  walkBoardNode(root.node, (node) => byId.set(node.id, node))
  const node = (id: string): BoardNode => {
    const found = byId.get(id)
    if (!found) {
      throw new Error(`no node ${id}`)
    }
    return found
  }
  return { root, node }
}

describe('isBoardSubtreeSettled', () => {
  it('needs the worker and every descendant completed or stopped', () => {
    const { node } = board([
      rel('m', 'a', DONE),
      rel('a', 'a1', STOPPED),
      rel('m', 'b', DONE),
      rel('b', 'b1', RUNNING),
      rel('m', 'c', FAILED)
    ])
    expect(isBoardSubtreeSettled(node('a'))).toBe(true)
    expect(isBoardSubtreeSettled(node('b'))).toBe(false)
    expect(isBoardSubtreeSettled(node('c'))).toBe(false)
    // A root has no dispatch, so it never folds.
    expect(isBoardSubtreeSettled(node('m'))).toBe(false)
  })
})

describe('boardFoldStacks', () => {
  const relations = [
    rel('m', 'a', DONE),
    rel('a', 'a1', DONE),
    rel('m', 'b', RUNNING),
    rel('m', 'c', STOPPED),
    rel('m', 'd', DONE),
    rel('d', 'd1', RUNNING),
    rel('d', 'd2', DONE)
  ]

  it('folds settled subtrees per parent and keeps a settled worker with open work', () => {
    const { root } = board(relations)
    const stacks = boardFoldStacks(root.node, { expanded: NONE, keepVisible: NONE })
    expect(stacks.get('m')?.nodes.map((node) => node.id)).toEqual(['a', 'c'])
    expect(stacks.get('m')?.hidden).toBe(3)
    expect(stacks.get('d')?.nodes.map((node) => node.id)).toEqual(['d2'])
    expect(stacks.has('a')).toBe(false)
  })

  it('leaves an unfolded parent and a subtree holding a kept node alone', () => {
    const { root } = board(relations)
    const expanded = boardFoldStacks(root.node, { expanded: new Set(['m']), keepVisible: NONE })
    expect(expanded.has('m')).toBe(false)
    expect(expanded.has('d')).toBe(true)
    const kept = boardFoldStacks(root.node, { expanded: NONE, keepVisible: new Set(['a1']) })
    expect(kept.get('m')?.nodes.map((node) => node.id)).toEqual(['c'])
  })

  it('lays a stack out as one column after the shown children, and hides what it folds', () => {
    const { root } = board(relations)
    const stacks = boardFoldStacks(root.node, { expanded: NONE, keepVisible: NONE })
    const layout = layoutBoardTree(root.node, NONE, stacks)
    for (const hidden of ['a', 'a1', 'c', 'd2']) {
      expect(layout.positions.has(hidden)).toBe(false)
    }
    const column = BOARD_NODE_WIDTH + 28
    // b, d1, then d's stack, then m's stack.
    expect(layout.positions.get('b')?.x).toBe(0)
    expect(layout.positions.get('d1')?.x).toBe(column)
    expect(layout.stackPositions.get('d')?.x).toBe(2 * column)
    expect(layout.stackPositions.get('m')?.x).toBe(3 * column)
    expect(layout.positions.get('d')?.x).toBe(1.5 * column)
    expect(layout.positions.get('m')?.x).toBe(1.5 * column)
    expect(layout.stackPositions.get('d')?.y).toBe(layout.positions.get('d1')?.y)
    // A collapsed parent shows neither its children nor its stack.
    const collapsed = layoutBoardTree(root.node, new Set(['d']), stacks)
    expect(collapsed.stackPositions.has('d')).toBe(false)
    expect(layoutBoardTree(root.node, NONE).stackPositions.size).toBe(0)
  })

  it('folds a parent whose children are all settled into a stack alone', () => {
    const { root } = board([rel('m', 'a', DONE), rel('m', 'b', STOPPED)])
    const stacks = boardFoldStacks(root.node, { expanded: NONE, keepVisible: NONE })
    const layout = layoutBoardTree(root.node, NONE, stacks)
    expect(layout.positions.get('m')?.x).toBe(0)
    expect(layout.stackPositions.get('m')?.x).toBe(0)
    expect(layout.width).toBe(BOARD_NODE_WIDTH)
  })
})

describe('isBoardFoldActive', () => {
  it('turns off when the switch is off or the filter asks for settled workers', () => {
    const filter = (statuses: string[]) => ({
      query: '',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test statuses are board statuses.
      statuses: new Set(statuses) as ReadonlySet<'completed'>
    })
    expect(isBoardFoldActive(true, filter([]))).toBe(true)
    expect(isBoardFoldActive(true, filter(['running']))).toBe(true)
    expect(isBoardFoldActive(false, filter([]))).toBe(false)
    expect(isBoardFoldActive(true, filter(['completed']))).toBe(false)
    expect(isBoardFoldActive(true, filter(['stopped']))).toBe(false)
  })
})

describe('isBoardRootAllSettled', () => {
  it('is true only when every worker is completed, stopped or archived, and one settled', () => {
    expect(isBoardRootAllSettled(board([rel('m', 'a', DONE), rel('m', 'b', STOPPED)]).root)).toBe(
      true
    )
    expect(isBoardRootAllSettled(board([rel('m', 'a', DONE), rel('m', 'b')]).root)).toBe(true)
    expect(isBoardRootAllSettled(board([rel('m', 'a', DONE), rel('m', 'b', FAILED)]).root)).toBe(
      false
    )
    expect(isBoardRootAllSettled(board([rel('m', 'a', RUNNING)]).root)).toBe(false)
    expect(isBoardRootAllSettled(board([rel('m', 'a')]).root)).toBe(false)
    const review = board([rel('m', 'a', { status: 'completed', awaiting: 'review' })]).root
    expect(isBoardRootAllSettled(review)).toBe(false)
  })
})
