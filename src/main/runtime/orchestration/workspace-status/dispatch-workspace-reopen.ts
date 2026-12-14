// A workspace marked done (or not started) that receives new dispatched work goes back to "in progress" on
// the workspace board, so its board status never claims "done" while a worker is running in it.
import type { DispatchRowChange } from '../db/worker-status-notice'

/** Board statuses a new dispatch moves back to {@link DISPATCH_REOPEN_STATUS}; every other status is the user's. */
const REOPENED_STATUSES: ReadonlySet<string> = new Set(['completed', 'todo'])
export const DISPATCH_REOPEN_STATUS = 'in-progress'

/** The board status a workspace takes when new work is dispatched into it; null keeps its current status. */
export function workspaceStatusAfterDispatch(current: string | null | undefined): string | null {
  return current && REOPENED_STATUSES.has(current) ? DISPATCH_REOPEN_STATUS : null
}

export type DispatchWorkspaceRow = {
  /** The dispatch is still pending or dispatched. */
  active: boolean
  /** The workspace its worker was placed in; null until worker-start places it. */
  worktreeId: string | null
}

export type DispatchWorkspaceReopenDeps = {
  readDispatch: (dispatchId: string) => DispatchWorkspaceRow | null
  /** The workspace's current board status; undefined when this host does not know the workspace. */
  readStatus: (worktreeId: string) => string | null | undefined | Promise<string | null | undefined>
  writeStatus: (worktreeId: string, status: string) => Promise<unknown>
  /** Which status a placed workspace moves to; defaults to Orca's workspace status rule. */
  statusAfterDispatch?: (current: string | null | undefined) => string | null
  /** Runs a check after the write that announced it, outside its transaction. */
  defer?: (run: () => void) => void
}

const MAX_PENDING = 500

/**
 * Watches dispatch row notices: a dispatch inserted in this process is followed until its worker has a
 * workspace, then that workspace's board status is reopened once. Dispatches that existed before
 * (restarts, settled work) are never touched.
 */
export function createDispatchWorkspaceReopen(deps: DispatchWorkspaceReopenDeps): {
  dispatchChanged: (dispatchId: string | null, change: DispatchRowChange) => void
} {
  const pending = new Set<string>()
  const scheduled = new Set<string>()
  const defer = deps.defer ?? ((run: () => void) => void setTimeout(run, 0))
  const statusAfter = deps.statusAfterDispatch ?? workspaceStatusAfterDispatch

  const reopenWorkspace = (worktreeId: string, current: string | null | undefined): void => {
    const next = statusAfter(current)
    if (!next) {
      return
    }
    void deps.writeStatus(worktreeId, next).catch((error: unknown) => {
      console.warn('[orchestration] could not reopen the dispatched workspace status:', error)
    })
  }

  const check = (dispatchId: string): void => {
    scheduled.delete(dispatchId)
    if (!pending.has(dispatchId)) {
      return
    }
    const row = deps.readDispatch(dispatchId)
    // A rolled-back insert reads as missing; a failed or stopped start is no longer active.
    if (!row || !row.active) {
      pending.delete(dispatchId)
      return
    }
    if (!row.worktreeId) {
      return
    }
    pending.delete(dispatchId)
    const worktreeId = row.worktreeId
    const current = deps.readStatus(worktreeId)
    if (current instanceof Promise) {
      void current
        .then((value) => reopenWorkspace(worktreeId, value))
        .catch((error: unknown) => {
          console.warn('[orchestration] could not read the dispatched workspace status:', error)
        })
      return
    }
    reopenWorkspace(worktreeId, current)
  }

  const dispatchChanged = (dispatchId: string | null, change: DispatchRowChange): void => {
    if (!dispatchId) {
      return
    }
    if (change === 'deleted') {
      pending.delete(dispatchId)
      return
    }
    if (change === 'inserted') {
      pending.add(dispatchId)
      if (pending.size > MAX_PENDING) {
        pending.delete(pending.values().next().value!)
      }
    }
    if (!pending.has(dispatchId) || scheduled.has(dispatchId)) {
      return
    }
    scheduled.add(dispatchId)
    defer(() => {
      try {
        check(dispatchId)
      } catch (error) {
        scheduled.delete(dispatchId)
        console.warn('[orchestration] could not read the dispatched workspace:', error)
      }
    })
  }

  return { dispatchChanged }
}
