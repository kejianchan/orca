import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import {
  boardNodeMatches,
  buildOrchestrationBoard,
  deriveBoardStatus,
  walkBoardNode
} from './orchestration-board-model'
import { BOARD_NODE_WIDTH, layoutBoardTree } from './orchestration-board-layout'

const NOW = Date.UTC(2026, 11, 8, 12)
const HOUR = 3_600_000

const rel = (
  parent: string,
  child: string,
  extra: Partial<SessionRelationView> = {}
): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'codex', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

function session(sessionId: string, title: string): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    id: `row-${sessionId}`,
    sessionId,
    title,
    agent: 'claude',
    branch: 'feat/x',
    cwd: '/work/x',
    modifiedAt: new Date(NOW - HOUR).toISOString(),
    updatedAt: new Date(NOW - HOUR).toISOString()
  } as AiVaultSession
}

describe('deriveBoardStatus', () => {
  it('reads a live dispatch, and a pending question turns an open one into waiting', () => {
    expect(deriveBoardStatus(rel('a', 'b', { live: { status: 'pending' } })).status).toBe('pending')
    expect(deriveBoardStatus(rel('a', 'b', { live: { status: 'dispatched' } })).status).toBe(
      'running'
    )
    const waiting = deriveBoardStatus(
      rel('a', 'b', { live: { status: 'dispatched', pendingQuestion: 'which year?' } })
    )
    expect(waiting.status).toBe('waiting')
    expect(waiting.pendingQuestion).toBe('which year?')
  })

  it('shows a failure with its reason, and tells a tripped circuit breaker apart', () => {
    const failed = deriveBoardStatus(
      rel('a', 'b', { live: { status: 'failed', failureReason: 'tests failed' } })
    )
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'tests failed' })
    expect(failed.circuitBroken).toBe(false)
    expect(
      deriveBoardStatus(rel('a', 'b', { live: { status: 'circuit_broken' } })).circuitBroken
    ).toBe(true)
  })

  it('falls back to the kept final state once the dispatch row is gone', () => {
    const done = deriveBoardStatus(
      rel('a', 'b', { finalState: { status: 'completed', endedAt: 5 } })
    )
    expect(done).toMatchObject({ status: 'completed', endedAt: 5 })
    const failed = deriveBoardStatus(
      rel('a', 'b', { finalState: { status: 'failed', failureReason: 'boom', endedAt: 6 } })
    )
    expect(failed).toMatchObject({ status: 'failed', failureReason: 'boom', endedAt: 6 })
  })

  it('calls a record with neither live nor final state archived', () => {
    expect(deriveBoardStatus(rel('a', 'b')).status).toBe('archived')
  })

  it('prefers live state over a stored final state', () => {
    const view = rel('a', 'b', {
      live: { status: 'dispatched' },
      finalState: { status: 'failed', endedAt: 1 }
    })
    expect(deriveBoardStatus(view).status).toBe('running')
  })
})

describe('buildOrchestrationBoard', () => {
  it('builds grandchildren, counts statuses and flags attention', () => {
    const relations = [
      rel('m', 'c1', { live: { status: 'dispatched' } }),
      rel('m', 'c2', { live: { status: 'failed', failureReason: 'x' } }),
      rel('c1', 'g1', { live: { status: 'dispatched', pendingQuestion: 'q?' } })
    ]
    const [root] = buildOrchestrationBoard(relations, [session('m', 'Main')], NOW)
    expect(root.node.id).toBe('m')
    expect(root.node.status).toBeNull()
    expect(root.descendantCount).toBe(3)
    expect(root.counts).toMatchObject({ running: 1, failed: 1, waiting: 1 })
    expect(root.attention).toBe(2)
    expect(root.node.children.map((child) => child.id)).toEqual(['c1', 'c2'])
    expect(root.node.children[0].children[0].status).toBe('waiting')
  })

  it('shows a parent Session History lacks as a root, and keeps the recorded agent', () => {
    const [root] = buildOrchestrationBoard([rel('gone', 'c1')], [], NOW)
    expect(root.node.id).toBe('gone')
    expect(root.node.session).toBeNull()
    expect(root.node.agent).toBe('claude')
    expect(root.node.children[0].agent).toBe('codex')
  })

  it('groups a root with live or recent dispatches as recent, the rest as older, newest first', () => {
    const relations = [
      rel('old', 'o1', { recordedAt: NOW - 50 * HOUR }),
      rel('fresh', 'f1', { recordedAt: NOW - 2 * HOUR }),
      rel('kept', 'k1', { recordedAt: NOW - 60 * HOUR, live: { status: 'completed' } })
    ]
    const roots = buildOrchestrationBoard(relations, [], NOW)
    const group = (id: string) => roots.find((root) => root.node.id === id)?.group
    expect(group('old')).toBe('older')
    expect(group('fresh')).toBe('recent')
    expect(group('kept')).toBe('recent')
    expect(roots[0].node.id).toBe('fresh')
  })

  it('cuts a cycle instead of looping', () => {
    const roots = buildOrchestrationBoard([rel('a', 'b'), rel('b', 'a')], [], NOW)
    let visited = 0
    for (const root of roots) {
      walkBoardNode(root.node, () => visited++)
    }
    expect(visited).toBeLessThanOrEqual(4)
  })

  it('returns nothing without records', () => {
    expect(buildOrchestrationBoard([], [session('m', 'Main')], NOW)).toEqual([])
  })
})

describe('boardNodeMatches', () => {
  const [root] = buildOrchestrationBoard(
    [rel('m', 'c1', { live: { status: 'failed' } })],
    [session('c1', 'Fix login')],
    NOW
  )
  const child = root.node.children[0]

  it('matches by title, branch or directory, and by status', () => {
    const none = new Set<never>()
    expect(boardNodeMatches(child, { query: 'login', statuses: none })).toBe(true)
    expect(boardNodeMatches(child, { query: 'feat/x', statuses: none })).toBe(true)
    expect(boardNodeMatches(child, { query: '/work', statuses: none })).toBe(true)
    expect(boardNodeMatches(child, { query: 'nope', statuses: none })).toBe(false)
    expect(boardNodeMatches(child, { query: '', statuses: new Set(['failed' as const]) })).toBe(
      true
    )
    expect(boardNodeMatches(child, { query: '', statuses: new Set(['running' as const]) })).toBe(
      false
    )
  })
})

describe('layoutBoardTree', () => {
  it('centers a parent over its children and drops a collapsed subtree', () => {
    const [root] = buildOrchestrationBoard([rel('m', 'a'), rel('m', 'b'), rel('a', 'g')], [], NOW)
    const open = layoutBoardTree(root.node, new Set())
    const x = (id: string) => open.positions.get(id)?.x
    // a's child g takes column 0, b column 1; a sits over g, m over a and b.
    expect(x('g')).toBe(0)
    expect(x('a')).toBe(0)
    expect(x('m')).toBe(((x('a') ?? 0) + (x('b') ?? 0)) / 2)
    const folded = layoutBoardTree(root.node, new Set(['a']))
    expect(folded.positions.has('g')).toBe(false)
    expect(folded.height).toBeLessThan(open.height)
    expect(open.width).toBeGreaterThanOrEqual(BOARD_NODE_WIDTH)
  })
})
