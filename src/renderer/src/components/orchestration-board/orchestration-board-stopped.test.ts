import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import {
  BOARD_FILTER_STATUSES,
  boardManualBlock,
  boardManualPreviousStatus,
  boardNodeMatches,
  buildOrchestrationBoard,
  deriveBoardStatus
} from './orchestration-board-model'
import { boardStopReason } from './orchestration-board-stop-reason'
import { boardManualPreviousLabel } from './orchestration-board-manual'
import { buildBoardTimeline } from './orchestration-board-timeline'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const t = (_key: string, fallback: string): string => fallback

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

describe('boardStopReason', () => {
  it('names only the reasons worker-stop and worker-abandon write', () => {
    expect(boardStopReason('stopped')).toBe('stopped')
    expect(boardStopReason('abandoned')).toBe('abandoned')
    expect(boardStopReason('tests failed')).toBeNull()
    expect(boardStopReason('Stopped')).toBeNull()
    expect(boardStopReason(null)).toBeNull()
    expect(boardStopReason(undefined)).toBeNull()
  })
})

describe('stopped dispatches', () => {
  it('reads a dispatch the main session stopped or abandoned as stopped, live or kept', () => {
    expect(
      deriveBoardStatus(rel('w', { live: { status: 'failed', failureReason: 'stopped' } }))
    ).toMatchObject({ status: 'stopped', failureReason: 'stopped', circuitBroken: false })
    expect(
      deriveBoardStatus(rel('w', { live: { status: 'failed', failureReason: 'abandoned' } })).status
    ).toBe('stopped')
    expect(
      deriveBoardStatus(
        rel('w', { finalState: { status: 'failed', failureReason: 'stopped', endedAt: 5 } })
      )
    ).toMatchObject({ status: 'stopped', endedAt: 5 })
    // The live row may lack the reason once the kept record has it.
    expect(
      deriveBoardStatus(
        rel('w', {
          live: { status: 'failed' },
          finalState: { status: 'failed', failureReason: 'stopped', endedAt: 5 }
        })
      ).status
    ).toBe('stopped')
  })

  it('keeps real failures and a tripped circuit breaker as failed', () => {
    expect(
      deriveBoardStatus(rel('w', { live: { status: 'failed', failureReason: 'tests failed' } }))
        .status
    ).toBe('failed')
    expect(deriveBoardStatus(rel('w', { live: { status: 'failed' } })).status).toBe('failed')
    expect(
      deriveBoardStatus(rel('w', { live: { status: 'circuit_broken', failureReason: 'stopped' } }))
        .status
    ).toBe('failed')
  })

  it('counts stopped apart from failed, outside what needs attention, and filters on it', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('s', { live: { status: 'failed', failureReason: 'stopped' } }),
        rel('f', { live: { status: 'failed', failureReason: 'boom' } })
      ],
      [session('m')],
      NOW
    )
    expect(root.counts).toMatchObject({ stopped: 1, failed: 1 })
    expect(root.attention).toBe(1)
    expect(BOARD_FILTER_STATUSES).toContain('stopped')
    const [stopped, failed] = root.node.children
    const stoppedOnly = { query: '', statuses: new Set(['stopped' as const]) }
    expect(boardNodeMatches(stopped, stoppedOnly)).toBe(true)
    expect(boardNodeMatches(failed, stoppedOnly)).toBe(false)
  })

  it('lets a stopped dispatch be marked completed, and remembers it was stopped', () => {
    const live = { status: 'failed' as const, failureReason: 'stopped' }
    expect(boardManualBlock(rel('w', { live }))).toBeNull()
    const previous = { status: 'failed' as const, failureReason: 'stopped' }
    expect(boardManualPreviousStatus(previous)).toBe('stopped')
    expect(boardManualPreviousStatus({ status: 'failed', failureReason: 'boom' })).toBe('failed')
    expect(boardManualPreviousLabel({ markedAt: 1, previous }, t)).toBe('Stopped')
    expect(
      boardManualPreviousLabel(
        { markedAt: 1, previous: { status: 'failed', failureReason: 'boom' } },
        t
      )
    ).toBe('Failed · boom')
  })

  it('puts the stop on the timeline, and keeps it under a manual mark', () => {
    const [root] = buildOrchestrationBoard(
      [
        rel('s', { live: { status: 'failed', failureReason: 'stopped', endedAt: NOW } }),
        rel('k', {
          live: { status: 'failed', failureReason: 'stopped', endedAt: NOW },
          manualState: {
            status: 'completed',
            markedAt: NOW,
            source: 'board',
            previous: { status: 'failed', failureReason: 'stopped' }
          }
        })
      ],
      [session('m')],
      NOW
    )
    const [stopped, marked] = root.node.children
    expect(buildBoardTimeline(stopped, root.node, t).map((entry) => entry.key)).toEqual([
      'dispatched',
      'stopped'
    ])
    expect(buildBoardTimeline(marked, root.node, t).map((entry) => entry.key)).toEqual([
      'dispatched',
      'stopped',
      'manual'
    ])
  })
})
