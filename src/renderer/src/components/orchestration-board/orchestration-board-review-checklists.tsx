import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type {
  ReviewChecklistFile,
  ReviewChecklistsResult,
  ReviewDispatchArgs,
  ReviewDispatchOutcome,
  ReviewEntryRef
} from '../../../../shared/session-relations/review-checklist-board'
import { buildBoardWorkspaceCatalog } from './orchestration-board-workspace'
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
  /** Entries of one of its checklists with their state; progress is read across all its checklists. */
  entriesOf: (workspaceKey: string, file: ReviewChecklistFile) => BoardReviewEntry[]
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

function useBoardReviewWorkspaces(): { key: string; name: string; path: string | null }[] {
  const worktrees = useAllWorktrees()
  const folders = useAppStore(selectFolderWorkspaces)
  const projectGroups = useAppStore((state) => state.projectGroups)
  const repos = useRepos()
  return useMemo(
    () =>
      [
        ...buildBoardWorkspaceCatalog({ worktrees, folders, repos, projectGroups }).byKey.values()
      ].map((info) => ({ key: info.key, name: info.name, path: info.path })),
    [folders, projectGroups, repos, worktrees]
  )
}

/** Reads the reviewer bots' checklists for the board and keeps them fresh; board-only writes go through it. */
export function BoardReviewChecklistsProvider({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  const [data, setData] = useState<ReviewChecklistsResult>(EMPTY)
  const signatureRef = useRef('')
  const mountedRef = useRef(true)
  const workspaces = useBoardReviewWorkspaces()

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
    void load()
    const timer = window.setInterval(() => void load(), REVIEW_POLL_MS)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [load])

  const byWorkspace = useMemo(
    () => attachReviewChecklists(data.files, workspaces),
    [data.files, workspaces]
  )

  const value = useMemo<BoardReviewChecklistsApi>(() => {
    const filesOf = (key: string): readonly ReviewChecklistFile[] => byWorkspace.get(key) ?? []
    const entriesOf = (key: string, file: ReviewChecklistFile): BoardReviewEntry[] =>
      buildBoardReviewEntries(
        file,
        reviewRecordsOf(data.state, key),
        reviewProgressById(filesOf(key))
      )
    return {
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
  }, [byWorkspace, data.state, load])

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
