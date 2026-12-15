import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { ReviewProjectSources } from '../../../../shared/session-relations/review-checklist-projects'

/** The repos, project groups and folder workspaces the shared project rule reads. */
export function useReviewProjectSources(): ReviewProjectSources {
  const repos = useRepos()
  const groups = useAppStore((state) => state.projectGroups)
  const folders = useAppStore(selectFolderWorkspaces)
  return useMemo(() => ({ repos, groups, folders }), [folders, groups, repos])
}
