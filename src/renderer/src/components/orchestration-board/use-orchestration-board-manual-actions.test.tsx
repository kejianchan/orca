// @vitest-environment happy-dom

import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { useOrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => {
  vi.clearAllMocks()
  Reflect.deleteProperty(window, 'api')
})

function stubIpc(result: unknown) {
  const setSessionRelationManualState = vi.fn().mockResolvedValue(result)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { aiVault: { setSessionRelationManualState } }
  })
  return setSessionRelationManualState
}

it('calls the IPC, confirms, and refreshes the board', async () => {
  const ipc = stubIpc({ ok: true })
  const refresh = vi.fn()
  const { result } = renderHook(() => useOrchestrationBoardManualActions(refresh))
  act(() => result.current.setCompleted('ctx_failed', true))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(ipc).toHaveBeenCalledWith({ dispatchId: 'ctx_failed', completed: true })
  expect(toast.success).toHaveBeenCalledOnce()
  expect(result.current.busy.size).toBe(0)
})

it('tells the user when the main process refuses, and still refreshes', async () => {
  stubIpc({ ok: false, reason: 'running' })
  const refresh = vi.fn()
  const { result } = renderHook(() => useOrchestrationBoardManualActions(refresh))
  act(() => result.current.setCompleted('ctx_open', true))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(toast.error).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
})
