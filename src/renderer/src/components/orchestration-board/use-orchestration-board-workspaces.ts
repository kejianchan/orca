import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { BoardRoot } from './orchestration-board-model'
import {
  buildBoardWorkspaceCatalog,
  resolveBoardWorkspaces,
  type BoardNodeWorkspace
} from './orchestration-board-workspace'

/** Per board node id, the workspace it runs in, re-read whenever the workspace catalog changes. */
export function useOrchestrationBoardWorkspaces(
  roots: readonly BoardRoot[]
): ReadonlyMap<string, BoardNodeWorkspace> {
  const worktrees = useAllWorktrees()
  const folderWorkspaces = useAppStore(selectFolderWorkspaces)
  const projectGroups = useAppStore((state) => state.projectGroups)
  const repos = useRepos()
  const catalog = useMemo(
    () =>
      buildBoardWorkspaceCatalog({
        worktrees,
        folderWorkspaces,
        repos,
        projectGroups
      }),
    [folderWorkspaces, projectGroups, repos, worktrees]
  )
  return useMemo(() => resolveBoardWorkspaces(roots, catalog), [catalog, roots])
}
