import { useCallback, useState } from 'react'

const HIDE_COMPLETED_KEY = 'orca.orchestrationBoard.hideCompleted'
const DONE_ROOTS_OPEN_KEY = 'orca.orchestrationBoard.doneRootsOpen'
const VIEW_KEY = 'orca.orchestrationBoard.view'

/** How the board lists sessions: dispatch trees per main session, workers grouped by workspace, or review checklists by project. */
export type OrchestrationBoardView = 'dispatch' | 'workspace' | 'review'

function readView(): OrchestrationBoardView {
  try {
    const stored = window.localStorage.getItem(VIEW_KEY)
    return stored === 'workspace' || stored === 'review' ? stored : 'dispatch'
  } catch {
    return 'dispatch'
  }
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key)
    return stored === null ? fallback : stored === 'true'
  } catch {
    return fallback
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {}
}

function useStoredFlag(key: string, fallback: boolean): [boolean, (value: boolean) => void] {
  const [value, setValue] = useState(() => readFlag(key, fallback))
  const set = useCallback(
    (next: boolean): void => {
      writeFlag(key, next)
      setValue(next)
    },
    [key]
  )
  return [value, set]
}

/** The board's remembered view, dispatch trees by default. */
export function useOrchestrationBoardViewPref(): [
  OrchestrationBoardView,
  (view: OrchestrationBoardView) => void
] {
  const [view, setView] = useState(readView)
  const set = useCallback((next: OrchestrationBoardView): void => {
    try {
      window.localStorage.setItem(VIEW_KEY, next)
    } catch {}
    setView(next)
  }, [])
  return [view, set]
}

/** The board's remembered folding choices: hide settled workers (on by default), and the all-settled roots group (closed by default). */
export function useOrchestrationBoardFoldPrefs(): {
  hideCompleted: boolean
  setHideCompleted: (value: boolean) => void
  doneRootsOpen: boolean
  setDoneRootsOpen: (value: boolean) => void
} {
  const [hideCompleted, setHideCompleted] = useStoredFlag(HIDE_COMPLETED_KEY, true)
  const [doneRootsOpen, setDoneRootsOpen] = useStoredFlag(DONE_ROOTS_OPEN_KEY, false)
  return { hideCompleted, setHideCompleted, doneRootsOpen, setDoneRootsOpen }
}
