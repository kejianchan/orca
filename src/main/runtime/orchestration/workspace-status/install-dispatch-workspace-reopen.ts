import type { Store } from '../../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { folderIdOfSelector } from '../../../../shared/workspace/identity/workspace-scope'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'
import {
  createDispatchWorkspaceReopen,
  type DispatchWorkspaceRow
} from './dispatch-workspace-reopen'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import {
  boardWorkspaceStatusAfterDispatch,
  isBoardWorkspaceStatusId
} from '../../../../shared/session-relations/board-workspace-status'
import {
  getBoardWorkspaceStatusStore,
  type BoardWorkspaceStatusStore
} from '../../../session-relations/board-workspace-status-store'

type ReopenRuntime = Pick<
  OrcaRuntimeService,
  | 'getExistingOrchestrationDb'
  | 'onDispatchRowChanged'
  | 'updateManagedWorktreeMeta'
  | 'updateFolderWorkspace'
>
type ReopenStore = Pick<Store, 'getWorktreeMeta' | 'getFolderWorkspaces'>

function readDispatchRow(runtime: ReopenRuntime, dispatchId: string): DispatchWorkspaceRow | null {
  const db = runtime.getExistingOrchestrationDb()
  const dispatch = db?.getDispatchContextById(dispatchId)
  if (!db || !dispatch) {
    return null
  }
  return {
    active: dispatch.status === 'pending' || dispatch.status === 'dispatched',
    worktreeId: normalizeSessionRelationWorkspaceId(db.getWorkerDispatch(dispatchId)?.worktree_id)
  }
}

/**
 * When a new dispatch places a worker in a workspace: Orca's workspace status moves from done or todo back to
 * in-progress, and the Orchestration Board's own status moves from awaiting acceptance or released back to in progress
 * (pending release stays).
 */
export function installDispatchWorkspaceReopen(
  runtime: ReopenRuntime,
  store: ReopenStore,
  boardStore?: BoardWorkspaceStatusStore
): () => void {
  // Resolved on first use: the profile path is read when a dispatch lands, not while the core is composed.
  const board = (): BoardWorkspaceStatusStore =>
    boardStore ?? getBoardWorkspaceStatusStore(getAppEnvironment().getPath('userData'))
  const reopen = createDispatchWorkspaceReopen({
    readDispatch: (dispatchId) => readDispatchRow(runtime, dispatchId),
    readStatus: (worktreeId) => {
      const folderId = folderIdOfSelector(worktreeId)
      if (folderId) {
        return store.getFolderWorkspaces().find((folder) => folder.id === folderId)?.workspaceStatus
      }
      return store.getWorktreeMeta(worktreeId)?.workspaceStatus
    },
    writeStatus: (worktreeId, workspaceStatus) => {
      const folderId = folderIdOfSelector(worktreeId)
      return folderId
        ? runtime.updateFolderWorkspace(folderId, { workspaceStatus })
        : runtime.updateManagedWorktreeMeta(`id:${worktreeId}`, { workspaceStatus }, undefined)
    }
  })
  const boardReopen = createDispatchWorkspaceReopen({
    readDispatch: (dispatchId) => readDispatchRow(runtime, dispatchId),
    readStatus: async (worktreeId) => (await board().get(worktreeId))?.status ?? null,
    writeStatus: (worktreeId, status) =>
      isBoardWorkspaceStatusId(status)
        ? board().set(worktreeId, status, 'dispatch')
        : Promise.resolve(false),
    statusAfterDispatch: (current) =>
      boardWorkspaceStatusAfterDispatch(isBoardWorkspaceStatusId(current) ? current : null)
  })
  const stopOrca = runtime.onDispatchRowChanged(reopen.dispatchChanged)
  const stopBoard = runtime.onDispatchRowChanged(boardReopen.dispatchChanged)
  return () => {
    stopOrca()
    stopBoard()
  }
}
