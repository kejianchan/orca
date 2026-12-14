import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAiVaultSessionRefresh } from '../right-sidebar/ai-vault/scanning/ai-vault-session-refresh'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { BoardWorkspaceStatusMap } from '../../../../shared/session-relations/board-workspace-status'
import { buildOrchestrationBoard, type BoardRoot } from './orchestration-board-model'

// Live dispatch state (a question asked, a worker settling) has no push signal here, so the board re-reads on a timer.
const RELATION_POLL_MS = 5_000
// Deep enough that a main session older than the default list still resolves its title.
const BOARD_SESSION_LIMIT = 1000

// Relative times and the 24-hour grouping follow this clock.
const CLOCK_TICK_MS = 60_000

type RelationsState = {
  relations: readonly SessionRelationView[]
  workspaceStatuses: BoardWorkspaceStatusMap
  loaded: boolean
}

const NO_WORKSPACE_STATUSES: BoardWorkspaceStatusMap = {}
const NO_RELATIONS: RelationsState = {
  relations: [],
  workspaceStatuses: NO_WORKSPACE_STATUSES,
  loaded: false
}

export function useOrchestrationBoardData(): {
  roots: BoardRoot[]
  sessions: readonly AiVaultSession[]
  /** The board's own workspace statuses, keyed by relation-record workspace id. */
  workspaceStatuses: BoardWorkspaceStatusMap
  now: number
  loading: boolean
  error: string | null
  refresh: () => void
} {
  const {
    sessions,
    loading: sessionsLoading,
    error,
    refresh: refreshSessions
  } = useAiVaultSessionRefresh([], LOCAL_EXECUTION_HOST_ID, BOARD_SESSION_LIMIT, false)
  const [state, setState] = useState<RelationsState>(NO_RELATIONS)
  const [now, setNow] = useState(() => Date.now())
  const signatureRef = useRef('')
  const mountedRef = useRef(true)

  const loadRelations = useCallback(async (): Promise<void> => {
    try {
      const result = await window.api.aiVault.listSessionRelations()
      if (!mountedRef.current) {
        return
      }
      const signature = JSON.stringify(result.relations)
      const workspaceStatuses = result.workspaceStatuses ?? NO_WORKSPACE_STATUSES
      const statusSignature = JSON.stringify(workspaceStatuses)
      if (signature === signatureRef.current) {
        // Same records: keep the identity so the graph does not re-layout, but let a first empty read settle.
        setState((current) => {
          const statusesSame = JSON.stringify(current.workspaceStatuses) === statusSignature
          return current.loaded && statusesSame
            ? current
            : {
                ...current,
                workspaceStatuses: statusesSame ? current.workspaceStatuses : workspaceStatuses,
                loaded: true
              }
        })
        return
      }
      signatureRef.current = signature
      setState({ relations: result.relations, workspaceStatuses, loaded: true })
    } catch (readError) {
      console.warn('[orchestration-board] could not read session relations:', readError)
      if (mountedRef.current) {
        setState((current) => (current.loaded ? current : { ...current, loaded: true }))
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void loadRelations()
    const timer = window.setInterval(() => void loadRelations(), RELATION_POLL_MS)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [loadRelations])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  const roots = useMemo(
    () => buildOrchestrationBoard(state.relations, sessions, now),
    [now, sessions, state.relations]
  )
  const refresh = useCallback((): void => {
    void loadRelations()
    void refreshSessions({ force: true })
  }, [loadRelations, refreshSessions])

  return {
    roots,
    sessions,
    workspaceStatuses: state.workspaceStatuses,
    now,
    loading: !state.loaded || (sessionsLoading && sessions.length === 0),
    error,
    refresh
  }
}
