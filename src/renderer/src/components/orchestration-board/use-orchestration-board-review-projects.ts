import { useMemo } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useRepos } from '@/store/repos/use-repository-catalog'
import type { ReviewProjectSources } from '../../../../shared/session-relations/review-checklist-projects'

/** The repos, project groups and folder workspaces the shared project rule reads. */
export function useReviewProjectSources(): ReviewProjectSources {
  const repos = useRepos()
  const groups = useAppStoreKey('projectGroups')
  const folders = useAppStoreKey('folderWorkspaces')
  return useMemo(() => ({ repos, groups, folders }), [folders, groups, repos])
}
