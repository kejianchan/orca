import { physicalWorkspaceOf } from '../workspace/identity/person-workspace-key'
import { normalizeWorkspaceSessionKeyToWorkspaceId } from '../workspace/identity/workspace-scope'

/**
 * The one form relation records keep a workspace in: a bare git worktree id (`repoId::path`) or `folder:<id>`.
 * A `worktree:`-prefixed key, a host-qualified identity and a teammate view key (read as the Home it shows) all
 * map onto it; blank reads as null.
 */
export function normalizeSessionRelationWorkspaceId(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) {
    return null
  }
  return normalizeWorkspaceSessionKeyToWorkspaceId(physicalWorkspaceOf(value)) || null
}
