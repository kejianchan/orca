import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { useAiVaultOriginalPaneActions } from '../right-sidebar/ai-vault/session-actions/ai-vault-original-pane-actions'
import type { BoardRoot } from './orchestration-board-model'
import {
  buildBoardWorkspaceCatalog,
  resolveBoardWorkspaces,
  type BoardWorkspaceCatalog,
  type BoardNodeWorkspace
} from './orchestration-board-workspace'

/** The renderer's workspaces by board key, rebuilt whenever worktrees, folders, repos or project groups change. */
export function useBoardWorkspaceCatalog(): BoardWorkspaceCatalog {
  const worktrees = useAllWorktrees()
  const folders = useAppStoreKey('folderWorkspaces')
  const projectGroups = useAppStoreKey('projectGroups')
  const repos = useRepos()
  return useMemo(
    () =>
      buildBoardWorkspaceCatalog({
        worktrees,
        folders,
        repos,
        projectGroups
      }),
    [folders, projectGroups, repos, worktrees]
  )
}

/** Per board node id, the workspace it runs in, re-read whenever the workspace catalog changes. */
export function useOrchestrationBoardWorkspaces(
  roots: readonly BoardRoot[]
): ReadonlyMap<string, BoardNodeWorkspace> {
  const catalog = useBoardWorkspaceCatalog()
  const { getSessionPaneOwnerWorkspaceId } = useAiVaultOriginalPaneActions()
  return useMemo(
    () => resolveBoardWorkspaces(roots, catalog, getSessionPaneOwnerWorkspaceId),
    [catalog, getSessionPaneOwnerWorkspaceId, roots]
  )
}
