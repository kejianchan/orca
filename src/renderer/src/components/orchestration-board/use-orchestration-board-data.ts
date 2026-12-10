import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAiVaultSessionRefresh } from '../right-sidebar/ai-vault/scanning/ai-vault-session-refresh'
import { installWindowVisibilityInterval } from '../../lib/window-activity/window-visibility-interval'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard, type BoardRoot } from './orchestration-board-model'

// Live dispatch state (a question asked, a worker settling) has no push signal here, so the board re-reads on a timer.
const RELATION_POLL_MS = 5_000
// Deep enough that a main session older than the default list still resolves its title.
const BOARD_SESSION_LIMIT = 1000

// Relative times and the 24-hour grouping follow this clock.
const CLOCK_TICK_MS = 60_000

type RelationsState = {
  relations: readonly SessionRelationView[]
  loaded: boolean
}

const NO_RELATIONS: RelationsState = { relations: [], loaded: false }

export function useOrchestrationBoardData(): {
  roots: BoardRoot[]
  sessions: readonly AiVaultSession[]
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
      if (signature === signatureRef.current) {
        // Same records: keep the identity so the graph does not re-layout, but let a first empty read settle.
        setState((current) => (current.loaded ? current : { ...current, loaded: true }))
        return
      }
      signatureRef.current = signature
      setState({ relations: result.relations, loaded: true })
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
    // The poll pauses while the window is hidden and catches up when it shows again.
    const stop = installWindowVisibilityInterval({
      run: () => void loadRelations(),
      intervalMs: RELATION_POLL_MS
    })
    return () => {
      mountedRef.current = false
      stop()
    }
  }, [loadRelations])

  useEffect(
    () =>
      installWindowVisibilityInterval({
        run: () => setNow(Date.now()),
        intervalMs: CLOCK_TICK_MS
      }),
    []
  )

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
    now,
    loading: !state.loaded || (sessionsLoading && sessions.length === 0),
    error,
    refresh
  }
}
