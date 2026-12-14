import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  effectiveBoardWorkspaceStatus,
  type BoardWorkspaceStatusId,
  type BoardWorkspaceStatusMap
} from '../../../../shared/session-relations/board-workspace-status'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'

/** The board's own workspace status, by board workspace key (`worktree:<id>` / `folder:<id>`). */
export type BoardWorkspaceStatusApi = {
  statusOf: (workspaceKey: string) => BoardWorkspaceStatusId
  setStatus: (workspaceKey: string, status: BoardWorkspaceStatusId) => void
}

const BoardWorkspaceStatusContext = createContext<BoardWorkspaceStatusApi | null>(null)

/** Board keys and recorded ids name a workspace in two forms; both read as the relation-record id. */
export function boardWorkspaceStatusId(workspaceKey: string): string | null {
  return normalizeSessionRelationWorkspaceId(workspaceKey)
}

/** A picked status shows at once; it is dropped once a read returns it, or when saving fails. */
export function mergeBoardWorkspaceStatuses(
  recorded: BoardWorkspaceStatusMap,
  picked: Readonly<Record<string, BoardWorkspaceStatusId>>
): (workspaceKey: string) => BoardWorkspaceStatusId {
  return (workspaceKey) => {
    const id = boardWorkspaceStatusId(workspaceKey)
    if (!id) {
      return effectiveBoardWorkspaceStatus(null)
    }
    return picked[id] ?? effectiveBoardWorkspaceStatus(recorded[id])
  }
}

export function BoardWorkspaceStatusProvider({
  recorded,
  refresh,
  children
}: {
  recorded: BoardWorkspaceStatusMap
  refresh: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const [picked, setPicked] = useState<Readonly<Record<string, BoardWorkspaceStatusId>>>({})

  useEffect(() => {
    // A read that already holds the picked status makes the local copy redundant.
    setPicked((current) => {
      const left = Object.entries(current).filter(([id, status]) => recorded[id]?.status !== status)
      return left.length === Object.keys(current).length ? current : Object.fromEntries(left)
    })
  }, [recorded])

  const setStatus = useCallback(
    (workspaceKey: string, status: BoardWorkspaceStatusId): void => {
      const id = boardWorkspaceStatusId(workspaceKey)
      if (!id) {
        return
      }
      setPicked((current) => ({ ...current, [id]: status }))
      const drop = (): void =>
        setPicked((current) => {
          const { [id]: _dropped, ...rest } = current
          return rest
        })
      void window.api.aiVault
        .setSessionRelationManualState({ workspaceId: id, boardStatus: status })
        .then((result) => {
          if (!result.ok) {
            console.warn(
              '[orchestration-board] could not save the workspace status:',
              result.reason
            )
            drop()
          }
          refresh()
        })
        .catch((error: unknown) => {
          console.warn('[orchestration-board] could not save the workspace status:', error)
          drop()
        })
    },
    [refresh]
  )

  const value = useMemo<BoardWorkspaceStatusApi>(
    () => ({ statusOf: mergeBoardWorkspaceStatuses(recorded, picked), setStatus }),
    [picked, recorded, setStatus]
  )
  return (
    <BoardWorkspaceStatusContext.Provider value={value}>
      {children}
    </BoardWorkspaceStatusContext.Provider>
  )
}

/** Null outside a provider (tests and fixtures render without one). */
export function useBoardWorkspaceStatus(): BoardWorkspaceStatusApi | null {
  return useContext(BoardWorkspaceStatusContext)
}
