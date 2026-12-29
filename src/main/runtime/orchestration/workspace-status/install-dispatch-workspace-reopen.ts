import type { Store } from '../../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { folderIdOfSelector } from '../../../../shared/workspace/identity/workspace-scope'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'
import { createDispatchWorkspaceReopen } from './dispatch-workspace-reopen'

type ReopenRuntime = Pick<OrcaRuntimeService, 'updateFolderWorkspace'> & {
  parts: {
    orchestration: Pick<OrcaRuntimeService['parts']['orchestration'], 'getExistingOrchestrationDb'>
    crew: Pick<OrcaRuntimeService['parts']['crew'], 'onDispatchRowChanged'>
    workspaces: Pick<OrcaRuntimeService['parts']['workspaces'], 'updateManagedWorktreeMeta'>
  }
}
type ReopenStore = Pick<Store, 'getWorktreeMeta' | 'getFolderWorkspaces'>

/** Moves a workspace marked done or todo back to in-progress when a new dispatch places a worker in it. */
export function installDispatchWorkspaceReopen(
  runtime: ReopenRuntime,
  store: ReopenStore
): () => void {
  const reopen = createDispatchWorkspaceReopen({
    readDispatch: (dispatchId) => {
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      const dispatch = db?.dispatches.getDispatchContextById(dispatchId)
      if (!db || !dispatch) {
        return null
      }
      return {
        active: dispatch.status === 'pending' || dispatch.status === 'dispatched',
        worktreeId: normalizeSessionRelationWorkspaceId(
          db.workerDispatches.getWorkerDispatch(dispatchId)?.worktree_id
        )
      }
    },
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
        : runtime.parts.workspaces.updateManagedWorktreeMeta(
            `id:${worktreeId}`,
            { workspaceStatus },
            undefined
          )
    }
  })
  return runtime.parts.crew.onDispatchRowChanged(reopen.dispatchChanged)
}
