import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { sessionWorkerLastActivityAt } from './session-worker-projection'

const evidence = (lastObservedAt: number | null) => ({
  evidence: { durable: true as const, liveStatus: 'fresh' as const, lastObservedAt }
})

describe('sessionWorkerLastActivityAt', () => {
  const rows = new Map([[chatPaneKey('chat-1'), { receivedAt: 900, evidenceObservedAt: 800 }]])

  it('prefers the terminal fleet evidence', () => {
    expect(sessionWorkerLastActivityAt(evidence(500), 'chat-1', rows)).toBe(500)
  })

  it("falls back to the chat's status row, by its evidence clock", () => {
    expect(sessionWorkerLastActivityAt(evidence(null), 'chat-1', rows)).toBe(800)
    const replayed = new Map([[chatPaneKey('chat-2'), { receivedAt: 900 }]])
    expect(sessionWorkerLastActivityAt(evidence(null), 'chat-2', replayed)).toBe(900)
  })

  it('is null when nothing was seen', () => {
    expect(sessionWorkerLastActivityAt(evidence(null), null, rows)).toBeNull()
    expect(sessionWorkerLastActivityAt(evidence(null), 'other', rows)).toBeNull()
  })
})
