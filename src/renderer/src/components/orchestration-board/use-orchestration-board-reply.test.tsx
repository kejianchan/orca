// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard } from './orchestration-board-model'

const state = vi.hoisted(() => {
  const unifiedTabsByWorktree: Record<string, { contentType: string; entityId: string }[]> = {
    'wt-home': [{ contentType: 'agent-session', entityId: 'orca-main' }]
  }
  const tabsByWorktree: Record<string, { id: string }[]> = {}
  return { unifiedTabsByWorktree, tabsByWorktree }
})
const sendMessageToAgent = vi.hoisted(() => vi.fn())

vi.mock('@/store/use-app-store-keys', () => ({
  useAppStoreFields: (_keys: readonly string[], select: (value: typeof state) => unknown) =>
    select(state)
}))
vi.mock('@/lib/agent-session/messaging/agent-message-send', () => ({ sendMessageToAgent }))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, options?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? ''))
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { toast } = await import('sonner')
const { useOrchestrationBoardReply } = await import('./use-orchestration-board-reply')

const NOW = Date.UTC(2026, 11, 10, 12)

function nodes(live: NonNullable<SessionRelationView['live']>) {
  const [root] = buildOrchestrationBoard(
    [
      {
        parent: { agent: 'claude', sessionId: 'm' },
        child: { agent: 'codex', sessionId: 'w' },
        dispatchId: 'ctx_1',
        recordedAt: NOW,
        live
      }
    ],
    [],
    NOW
  )
  return { node: root.node.children[0], parent: root.node }
}

afterEach(() => {
  vi.clearAllMocks()
})

it('writes the approval into the main session chat that dispatched the worker', async () => {
  sendMessageToAgent.mockResolvedValue({ status: 'sent' })
  const { node, parent } = nodes({
    status: 'completed',
    awaiting: 'review',
    coordinator: { orcaSessionId: 'orca-main', paneKey: null }
  })
  const { result } = renderHook(() => useOrchestrationBoardReply(node, parent))
  expect(result.current.target?.kind).toBe('chat')
  let ok = false
  await act(async () => {
    ok = await result.current.send('approve', '')
  })
  expect(ok).toBe(true)
  expect(sendMessageToAgent).toHaveBeenCalledWith({
    worktreeId: 'wt-home',
    target: { kind: 'structured-session', sessionId: 'orca-main' },
    prompt: '[Board review] Worker "w" (dispatch ctx_1): approved.'
  })
  expect(toast.success).toHaveBeenCalledTimes(1)
})

it('reports a refused send and keeps the reply', async () => {
  sendMessageToAgent.mockResolvedValue({ status: 'not-ready', code: 'session-send-refused' })
  const { node, parent } = nodes({
    status: 'dispatched',
    pendingQuestion: 'q',
    coordinator: { orcaSessionId: 'orca-main', paneKey: null }
  })
  const { result } = renderHook(() => useOrchestrationBoardReply(node, parent))
  let ok = true
  await act(async () => {
    ok = await result.current.send('reply', 'hi')
  })
  expect(ok).toBe(false)
  expect(toast.error).toHaveBeenCalledTimes(1)
})

it('sends nothing when the main session is not open', async () => {
  const { node, parent } = nodes({
    status: 'completed',
    awaiting: 'reply',
    coordinator: { orcaSessionId: 'closed', paneKey: null }
  })
  const { result } = renderHook(() => useOrchestrationBoardReply(node, parent))
  expect(result.current.target).toBeNull()
  await act(async () => {
    expect(await result.current.send('reply', 'hi')).toBe(false)
  })
  expect(sendMessageToAgent).not.toHaveBeenCalled()
})
