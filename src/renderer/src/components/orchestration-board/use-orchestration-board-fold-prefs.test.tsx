// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useOrchestrationBoardFoldPrefs } from './use-orchestration-board-fold-prefs'

afterEach(() => {
  window.localStorage.clear()
})

it('hides completed work and keeps the all-completed group closed by default', () => {
  const { result } = renderHook(() => useOrchestrationBoardFoldPrefs())
  expect(result.current.hideCompleted).toBe(true)
  expect(result.current.doneRootsOpen).toBe(false)
})

it('remembers both choices across mounts', () => {
  const first = renderHook(() => useOrchestrationBoardFoldPrefs())
  act(() => {
    first.result.current.setHideCompleted(false)
    first.result.current.setDoneRootsOpen(true)
  })
  expect(first.result.current.hideCompleted).toBe(false)
  first.unmount()
  const second = renderHook(() => useOrchestrationBoardFoldPrefs())
  expect(second.result.current.hideCompleted).toBe(false)
  expect(second.result.current.doneRootsOpen).toBe(true)
})
