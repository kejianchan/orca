import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ReviewBoardState,
  ReviewChecklistFile,
  ReviewChecklistsResult,
  ReviewDispatchArgs,
  ReviewDispatchOutcome,
  ReviewEntryRef,
  ReviewUnimportedFile
} from '../../../../shared/session-relations/review-checklist-board'
import {
  attachReviewChecklists,
  buildBoardReviewEntries,
  countUnhandled,
  reviewProgressById,
  reviewRecordsOf,
  type BoardReviewEntry
} from './orchestration-board-review-checklist'

// Checklists change once a night and on a re-review; a slow poll plus the board's own refresh is enough.
const REVIEW_POLL_MS = 30_000

const EMPTY: ReviewChecklistsResult = { files: [], state: {} }

export type BoardReviewChecklistsApi = {
  /** The workspace's checklists, newest first. */
  filesOf: (workspaceKey: string) => readonly ReviewChecklistFile[]
  /** Checklist files under bot homes that were never imported (`orca review-checklist import`). */
  unimported: readonly ReviewUnimportedFile[]
  /** Entries of one of its checklists with their state; progress is read across all its checklists. */
  entriesOf: (workspaceKey: string, file: ReviewChecklistFile) => BoardReviewEntry[]
  /** Every workspace that has a checklist, as the board key `filesOf` takes. */
  workspaceKeys: readonly string[]
  /** Relation-record ids (`repoId::path`, `folder:<id>`) of those workspaces, for project derivation. */
  recordKeys: readonly string[]
  /** The board's per-workspace entry records (dispatch history, won't fix). */
  state: ReviewBoardState
  /** The machine's home directory, to write as `~` in what the board sends. */
  homeDir: string | undefined
  /** Unhandled entries in the workspace's newest checklist; null when it has none. */
  unhandledOf: (workspaceKey: string) => number | null
  mark: (
    workspaceKey: string,
    entries: readonly ReviewEntryRef[],
    wontfix: boolean
  ) => Promise<boolean>
  dispatch: (args: ReviewDispatchArgs) => Promise<ReviewDispatchOutcome>
  refresh: () => void
}

const BoardReviewChecklistsContext = createContext<BoardReviewChecklistsApi | null>(null)

/** Reads the review checklists Orca keeps for the board and keeps them fresh; board-only writes go through it. */
export function BoardReviewChecklistsProvider({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  const [data, setData] = useState<ReviewChecklistsResult>(EMPTY)
  const signatureRef = useRef('')
  const mountedRef = useRef(true)

  const load = useCallback(async (): Promise<void> => {
    try {
      const result = await window.api.aiVault.listReviewChecklists()
      if (!mountedRef.current) {
        return
      }
      const signature = JSON.stringify(result)
      if (signature !== signatureRef.current) {
        signatureRef.current = signature
        setData(result)
      }
    } catch (error) {
      console.warn('[orchestration-board] could not read review checklists:', error)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    const stopPolling = installWindowVisibilityInterval({
      run: () => void load(),
      intervalMs: REVIEW_POLL_MS
    })
    return () => {
      mountedRef.current = false
      stopPolling()
    }
  }, [load])

  const byWorkspace = useMemo(() => attachReviewChecklists(data.files), [data.files])

  const value = useMemo<BoardReviewChecklistsApi>(() => {
    const filesOf = (key: string): readonly ReviewChecklistFile[] => byWorkspace.get(key) ?? []
    const entriesOf = (key: string, file: ReviewChecklistFile): BoardReviewEntry[] =>
      buildBoardReviewEntries(
        file,
        reviewRecordsOf(data.state, key),
        reviewProgressById(filesOf(key).map((file) => file.progress))
      )
    return {
      unimported: data.unimported ?? [],
      workspaceKeys: [...byWorkspace.keys()],
      recordKeys: [...new Set(data.files.map((file) => file.workspaceKey))],
      state: data.state,
      homeDir: data.homeDir,
      filesOf,
      entriesOf,
      unhandledOf: (key) => {
        const newest = filesOf(key)[0]
        return newest ? countUnhandled(entriesOf(key, newest)) : null
      },
      mark: async (key, entries, wontfix) => {
        const result = await window.api.aiVault.markReviewEntries({
          workspaceId: key,
          entries: [...entries],
          wontfix
        })
        void load()
        return result.ok
      },
      dispatch: async (args) => {
        const result = await window.api.aiVault.dispatchReviewEntries(args)
        void load()
        return result
      },
      refresh: () => void load()
    }
  }, [byWorkspace, data.files, data.homeDir, data.state, data.unimported, load])

  return (
    <BoardReviewChecklistsContext.Provider value={value}>
      {children}
    </BoardReviewChecklistsContext.Provider>
  )
}

/** Null outside a provider (tests and fixtures render without one). */
export function useBoardReviewChecklists(): BoardReviewChecklistsApi | null {
  return useContext(BoardReviewChecklistsContext)
}
