// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  useOrchestrationBoardFoldPrefs,
  useOrchestrationBoardViewPref
} from './use-orchestration-board-fold-prefs'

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

it('reads a remembered workspace view as dispatch trees and remembers the review view', () => {
  window.localStorage.setItem('orca.orchestrationBoard.view', 'workspace')
  const first = renderHook(() => useOrchestrationBoardViewPref())
  expect(first.result.current[0]).toBe('dispatch')
  act(() => first.result.current[1]('review'))
  expect(first.result.current[0]).toBe('review')
  first.unmount()
  const second = renderHook(() => useOrchestrationBoardViewPref())
  expect(second.result.current[0]).toBe('review')
})

it('reads an unknown stored view as dispatch trees', () => {
  window.localStorage.setItem('orca.orchestrationBoard.view', 'kanban')
  const { result } = renderHook(() => useOrchestrationBoardViewPref())
  expect(result.current[0]).toBe('dispatch')
})
