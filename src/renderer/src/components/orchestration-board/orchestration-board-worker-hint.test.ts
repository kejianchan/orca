import { describe, expect, it } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { SessionRelationWorkerActivity } from '../../../../shared/session-relations/session-relation-board-facts'
import { buildOrchestrationBoard, type BoardNode } from './orchestration-board-model'
import {
  BOARD_WORKER_QUIET_WARN_MS,
  boardWorkerHint,
  formatBoardQuiet
} from './orchestration-board-worker-hint'

const NOW = Date.UTC(2026, 11, 10, 12)
const MIN = 60_000
const t = (_key: string, fallback: string, options?: Record<string, unknown>): string =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options?.[name] ?? ''))

function node(
  live: NonNullable<SessionRelationView['live']>,
  worker?: SessionRelationWorkerActivity,
  extra: Partial<SessionRelationView> = {}
): BoardNode {
  const [root] = buildOrchestrationBoard(
    [
      {
        parent: { agent: 'claude', sessionId: 'm' },
        child: { agent: 'codex', sessionId: 'w' },
        dispatchId: 'd-w',
        recordedAt: NOW - 60 * MIN,
        live,
        ...(worker ? { worker } : {}),
        ...extra
      }
    ],
    [],
    NOW
  )
  return root.node.children[0]
}

const working = (quietMs: number): SessionRelationWorkerActivity => ({
  activity: 'working',
  liveness: 'live',
  lastActivityAt: NOW - quietMs
})

describe('formatBoardQuiet', () => {
  it('floors to minutes, hours and days', () => {
    expect(formatBoardQuiet(59_000, t)).toBe('0 min')
    expect(formatBoardQuiet(6 * MIN + 59_000, t)).toBe('6 min')
    expect(formatBoardQuiet(125 * MIN, t)).toBe('2 h')
    expect(formatBoardQuiet(50 * 60 * MIN, t)).toBe('2 d')
  })
})

describe('boardWorkerHint', () => {
  it('shows how long a working worker has been quiet, warning from ten minutes', () => {
    const running = { status: 'dispatched' as const }
    expect(boardWorkerHint(node(running, working(20_000)), NOW, t)).toEqual({
      text: 'Working · active just now',
      warn: false
    })
    expect(boardWorkerHint(node(running, working(6 * MIN)), NOW, t)).toEqual({
      text: 'Working · no activity for 6 min',
      warn: false
    })
    expect(boardWorkerHint(node(running, working(BOARD_WORKER_QUIET_WARN_MS)), NOW, t)).toEqual({
      text: 'Working · no activity for 10 min',
      warn: true
    })
  })

  it('names an idle worker, and warns when it idles long on an open dispatch', () => {
    const idle = (status: 'dispatched' | 'completed', quiet: number) =>
      boardWorkerHint(
        node(status === 'completed' ? { status, awaiting: 'review' } : { status }, {
          activity: 'done',
          liveness: 'live',
          lastActivityAt: NOW - quiet
        }),
        NOW,
        t
      )
    expect(idle('dispatched', 3 * MIN)).toEqual({ text: 'Idle 3 min', warn: false })
    expect(idle('dispatched', 12 * MIN)).toEqual({ text: 'Idle 12 min', warn: true })
    // Waiting for your review is expected to idle.
    expect(idle('completed', 40 * MIN)).toEqual({ text: 'Idle 40 min', warn: false })
  })

  it('flags an exited terminal, and says nothing it cannot know', () => {
    const exited: SessionRelationWorkerActivity = {
      activity: 'unknown',
      liveness: 'exited',
      lastActivityAt: null
    }
    expect(boardWorkerHint(node({ status: 'dispatched' }, exited), NOW, t)).toEqual({
      text: 'Terminal exited',
      warn: true
    })
    expect(
      boardWorkerHint(
        node(
          { status: 'dispatched' },
          { activity: 'unknown', liveness: 'unverifiable', lastActivityAt: NOW - 30 * MIN }
        ),
        NOW,
        t
      )
    ).toEqual({ text: 'Status unknown · no update in 30 min', warn: false })
    expect(
      boardWorkerHint(
        node(
          { status: 'dispatched' },
          { activity: 'unknown', liveness: 'live', lastActivityAt: null }
        ),
        NOW,
        t
      )
    ).toEqual({ text: 'Status unknown', warn: false })
  })

  it('shows nothing without a worker read, for a settled dispatch, or a manual mark', () => {
    expect(boardWorkerHint(node({ status: 'dispatched' }), NOW, t)).toBeNull()
    expect(boardWorkerHint(node({ status: 'completed' }, working(MIN)), NOW, t)).toBeNull()
    expect(
      boardWorkerHint(node({ status: 'failed', failureReason: 'stopped' }, working(MIN)), NOW, t)
    ).toBeNull()
    const marked = node({ status: 'completed', awaiting: 'review' }, working(MIN), {
      manualState: {
        status: 'completed',
        markedAt: NOW,
        source: 'board',
        previous: { status: 'completed', awaiting: 'review' }
      }
    })
    expect(boardWorkerHint(marked, NOW, t)).toBeNull()
  })
})
