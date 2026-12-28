import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  boardManualBlock,
  boardNodeBot,
  boardNodeMatches,
  boardNodeTitle,
  boardRootTitle,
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

describe('boardNodeTitle', () => {
  it('replaces only the automatic follow-up name, and keeps replacing it after a normal dispatch', () => {
    const relations = ['renamed', 'named'].flatMap((child) => [
      rel('main', child, { recordedAt: NOW - 2 * HOUR, autoFollowUpTitle: 'ship the report' }),
      rel('main', child, { dispatchId: `d2-${child}` })
    ])
    const [root] = buildOrchestrationBoard(
      relations,
      [session('renamed', ' New messages '), session('named', 'My own name')],
      NOW
    )
    expect(root!.node.children.map(boardNodeTitle)).toEqual(['ship the report', 'My own name'])
  })
})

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

  it('reads a completed report that waits on the user as review or waiting, live or kept', () => {
    const live = (awaiting?: 'review' | 'reply') =>
      deriveBoardStatus(
        rel('a', 'b', {
          live: { status: 'completed', endedAt: 9, ...(awaiting ? { awaiting } : {}) }
        })
      )
    expect(live('review')).toMatchObject({ status: 'review', endedAt: 9, pendingQuestion: null })
    expect(live('reply')).toMatchObject({ status: 'waiting', endedAt: 9, pendingQuestion: null })
    expect(live().status).toBe('completed')
    expect(
      deriveBoardStatus(
        rel('a', 'b', { finalState: { status: 'completed', endedAt: 5, awaiting: 'review' } })
      ).status
    ).toBe('review')
    expect(
      deriveBoardStatus(
        rel('a', 'b', { finalState: { status: 'completed', endedAt: 5, awaiting: 'reply' } })
      ).status
    ).toBe('waiting')
  })

  it('reads a manual mark as completed and keeps the failure it replaced', () => {
    const manualState = {
      status: 'completed' as const,
      markedAt: 50,
      source: 'board' as const,
      previous: { status: 'failed' as const, failureReason: 'stopped' }
    }
    const derived = deriveBoardStatus(
      rel('a', 'b', {
        live: { status: 'failed', failureReason: 'stopped', endedAt: 40 },
        finalState: { status: 'failed', failureReason: 'stopped', endedAt: 40 },
        manualState
      })
    )
    expect(derived).toMatchObject({
      status: 'completed',
      failureReason: 'stopped',
      endedAt: 40,
      manual: { markedAt: 50, previous: { status: 'failed', failureReason: 'stopped' } }
    })
    expect(deriveBoardStatus(rel('a', 'b', { live: { status: 'failed' } })).manual).toBeNull()
  })

  it('prefers live state over a stored final state', () => {
    const view = rel('a', 'b', {
      live: { status: 'dispatched' },
      finalState: { status: 'failed', endedAt: 1 }
    })
    expect(deriveBoardStatus(view).status).toBe('running')
  })
})

describe('boardManualBlock', () => {
  it('allows only failed, stopped or archived dispatches, and hides it for a plain completion', () => {
    expect(boardManualBlock(rel('a', 'b', { live: { status: 'failed' } }))).toBeNull()
    expect(boardManualBlock(rel('a', 'b', { live: { status: 'circuit_broken' } }))).toBeNull()
    // A report waiting on the user is closed by Accept, not by a manual mark.
    expect(
      boardManualBlock(rel('a', 'b', { live: { status: 'completed', awaiting: 'review' } }))
    ).toBe('awaiting')
    expect(
      boardManualBlock(rel('a', 'b', { live: { status: 'completed', awaiting: 'reply' } }))
    ).toBe('awaiting')
    expect(boardManualBlock(rel('a', 'b'))).toBeNull()
    expect(boardManualBlock(rel('a', 'b', { live: { status: 'pending' } }))).toBe('pending')
    expect(boardManualBlock(rel('a', 'b', { live: { status: 'dispatched' } }))).toBe('running')
    expect(
      boardManualBlock(rel('a', 'b', { live: { status: 'dispatched', pendingQuestion: 'q?' } }))
    ).toBe('question')
    expect(boardManualBlock(rel('a', 'b', { live: { status: 'completed' } }))).toBe('completed')
    expect(
      boardManualBlock(rel('a', 'b', { finalState: { status: 'completed', endedAt: 1 } }))
    ).toBe('completed')
  })
})

describe('buildOrchestrationBoard', () => {
  it('counts a manually completed worker as completed, not as needing attention', () => {
    const relations = [
      rel('m', 'c1', {
        live: { status: 'failed', failureReason: 'stopped' },
        manualState: {
          status: 'completed',
          markedAt: NOW,
          source: 'board',
          previous: { status: 'failed', failureReason: 'stopped' }
        }
      }),
      rel('m', 'c2', { live: { status: 'failed' } })
    ]
    const [root] = buildOrchestrationBoard(relations, [session('m', 'Main')], NOW)
    expect(root.counts).toMatchObject({ completed: 1, failed: 1 })
    expect(root.attention).toBe(1)
    const [marked, failed] = root.node.children
    expect(marked).toMatchObject({ status: 'completed', manualBlock: null })
    expect(marked.manual?.previous.status).toBe('failed')
    expect(marked.dispatches[0].manual?.markedAt).toBe(NOW)
    expect(failed.manual).toBeNull()
    const completedOnly = { query: '', statuses: new Set(['completed' as const]) }
    expect(boardNodeMatches(marked, completedOnly)).toBe(true)
    expect(boardNodeMatches(failed, completedOnly)).toBe(false)
  })

  it('marks each dispatch in the history on its own', () => {
    const relations = [
      rel('m', 'w', {
        dispatchId: 'd1',
        recordedAt: NOW - 3 * HOUR,
        finalState: { status: 'failed', endedAt: NOW - 3 * HOUR + 1 },
        manualState: {
          status: 'completed',
          markedAt: NOW,
          source: 'board',
          previous: { status: 'failed' }
        }
      }),
      rel('m', 'w', { dispatchId: 'd2', recordedAt: NOW - HOUR, live: { status: 'dispatched' } })
    ]
    const [root] = buildOrchestrationBoard(relations, [session('m', 'Main')], NOW)
    const [worker] = root.node.children
    expect(worker).toMatchObject({ status: 'running', manual: null, manualBlock: 'running' })
    expect(worker.dispatches.map((entry) => [entry.status, entry.manualBlock])).toEqual([
      ['completed', null],
      ['running', 'running']
    ])
    expect(worker.dispatches[0].manual).not.toBeNull()
  })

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

  it('shows the latest dispatch to a worker, keeps the others as its history, and counts it once', () => {
    const relations = [
      rel('m', 'w', {
        dispatchId: 'd1',
        recordedAt: NOW - 3 * HOUR,
        finalState: { status: 'completed', endedAt: NOW - 3 * HOUR + 1 }
      }),
      rel('m', 'w', {
        dispatchId: 'd3',
        recordedAt: NOW - HOUR,
        live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR + 5 }
      }),
      rel('m', 'w', {
        dispatchId: 'd2',
        recordedAt: NOW - 2 * HOUR,
        live: { status: 'completed', awaiting: 'review', endedAt: NOW - 2 * HOUR + 5 }
      }),
      rel('m', 'other', { live: { status: 'completed' } })
    ]
    const [root] = buildOrchestrationBoard(relations, [], NOW)
    const worker = root.node.children.find((child) => child.id === 'w')
    expect(worker).toMatchObject({
      dispatchId: 'd3',
      status: 'review',
      dispatchedAt: NOW - HOUR,
      endedAt: NOW - HOUR + 5
    })
    expect(worker?.dispatches.map((entry) => [entry.dispatchId, entry.status])).toEqual([
      ['d1', 'completed'],
      ['d2', 'review'],
      ['d3', 'review']
    ])
    expect(root.node.children).toHaveLength(2)
    expect(root.descendantCount).toBe(2)
    expect(root.counts).toMatchObject({ review: 1, completed: 1 })
    expect(root.attention).toBe(1)
    expect(root.node.dispatches).toEqual([])
  })

  it('reads a follow-up still running as running, whatever earlier dispatches said', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('m', 'w', {
          dispatchId: 'd1',
          recordedAt: NOW - 2 * HOUR,
          live: { status: 'completed' }
        }),
        rel('m', 'w', { dispatchId: 'd2', recordedAt: NOW - HOUR, live: { status: 'dispatched' } })
      ],
      [],
      NOW
    )
    expect(root.node.children[0]).toMatchObject({ dispatchId: 'd2', status: 'running' })
    expect(root.attention).toBe(0)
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

  it('filters by the review status', () => {
    const [reviewRoot] = buildOrchestrationBoard(
      [rel('m', 'r', { live: { status: 'completed', awaiting: 'review' } })],
      [],
      NOW
    )
    const reviewed = reviewRoot.node.children[0]
    expect(boardNodeMatches(reviewed, { query: '', statuses: new Set(['review' as const]) })).toBe(
      true
    )
    expect(
      boardNodeMatches(reviewed, { query: '', statuses: new Set(['completed' as const]) })
    ).toBe(false)
  })
})

describe('boardNodeBot and boardRootTitle', () => {
  function bot(
    id: string,
    name: string,
    folderWorkspaceId: string,
    hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
  ): Bot {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the resolver reads only these fields.
    return { id, name, folderWorkspaceId, hostId, chatSessionId: null } as unknown as Bot
  }
  function chat(sessionId: string, workspaceId: string): AiVaultSession {
    return {
      ...session(sessionId, 'Home'),
      structuredSession: { sessionId: `orca-${sessionId}`, workspaceId }
    }
  }
  const bots = [bot('b1', 'Chen', 'f-chen'), bot('b2', 'Starting Bot', 'f-start')]

  it('names each bot Home by the bot whose home workspace holds it', () => {
    const roots = buildOrchestrationBoard(
      [rel('m1', 'w1'), rel('m2', 'w2')],
      [chat('m1', 'folder:f-chen'), chat('m2', 'folder:f-start')],
      NOW
    )
    const titles = roots.map((root) => boardRootTitle(root.node, boardNodeBot(root.node, bots)))
    expect(titles.sort()).toEqual(['Chen · Home', 'Starting Bot · Home'])
  })

  it('keeps the plain title when no bot owns the chat', () => {
    const [cli] = buildOrchestrationBoard([rel('m', 'w')], [session('m', 'CLI main')], NOW)
    expect(boardNodeBot(cli.node, bots)).toBeNull()
    expect(boardRootTitle(cli.node, null)).toBe('CLI main')
    const [gone] = buildOrchestrationBoard([rel('m', 'w')], [chat('m', 'folder:f-deleted')], NOW)
    expect(boardNodeBot(gone.node, bots)).toBeNull()
    const [missing] = buildOrchestrationBoard([rel('m', 'w')], [], NOW)
    expect(boardNodeBot(missing.node, bots)).toBeNull()
    expect(boardNodeBot(gone.node, [])).toBeNull()
  })

  it('keeps the bot of a chat conversation left behind by /clear, and marks only that one cleared', () => {
    // The chat moved from `old` to `new`: History lists `new` under the chat, `old` as a plain row.
    const roots = buildOrchestrationBoard(
      [
        rel('old', 'w1', {
          recordedAt: NOW - 2 * HOUR,
          parentOrcaSessionId: 'orca-chat',
          parentWorkspaceId: 'folder:f-start'
        }),
        rel('new', 'w2', { parentOrcaSessionId: 'orca-chat', parentWorkspaceId: 'folder:f-start' })
      ],
      [
        session('old', 'Home'),
        {
          ...session('new', 'Home'),
          structuredSession: { sessionId: 'orca-chat', workspaceId: 'folder:f-start' }
        }
      ],
      NOW
    )
    const byId = new Map(roots.map((root) => [root.node.id, root.node]))
    const before = byId.get('old')!
    const after = byId.get('new')!
    expect(boardRootTitle(before, boardNodeBot(before, bots))).toBe('Starting Bot · Home')
    expect(boardRootTitle(after, boardNodeBot(after, bots))).toBe('Starting Bot · Home')
    expect(before.coordinatorChat).toEqual({
      orcaSessionId: 'orca-chat',
      workspaceId: 'folder:f-start',
      cleared: true
    })
    expect(after.coordinatorChat?.cleared).toBe(false)
  })

  it('marks nothing cleared when the chat is gone or the records predate the chat id', () => {
    const [orphan] = buildOrchestrationBoard(
      [rel('old', 'w', { parentOrcaSessionId: 'orca-gone', parentWorkspaceId: 'folder:f-start' })],
      [session('old', 'Home')],
      NOW
    )
    expect(orphan.node.coordinatorChat?.cleared).toBe(false)
    expect(boardNodeBot(orphan.node, bots)?.name).toBe('Starting Bot')
    const [legacy] = buildOrchestrationBoard([rel('m', 'w')], [session('m', 'CLI main')], NOW)
    expect(legacy.node.coordinatorChat).toBeNull()
  })

  it('ignores a bot on another host with the same home workspace', () => {
    const [root] = buildOrchestrationBoard([rel('m', 'w')], [chat('m', 'folder:f-x')], NOW)
    expect(boardNodeBot(root.node, [bot('b3', 'Remote', 'f-x', 'ssh:other')])).toBeNull()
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
