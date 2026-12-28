// A worker names its report relative to the folder it worked in; the chat that opens it has another, so only an
// absolute path leaves the main process.
import { posix, win32 } from 'node:path'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'

let folderPathOf: (folderWorkspaceId: string) => string | null = () => null

/** Lets folder workspaces be placed without importing the store; set once at startup. */
export function setReportFolderPathSource(source: typeof folderPathOf): void {
  folderPathOf = source
}

const isAbsolute = (path: string): boolean =>
  posix.isAbsolute(path) || win32.isAbsolute(path) || /^~(?:$|[\\/])/.test(path)

function rootOf(workspaceId: string): string | null {
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type === 'folder') {
    return folderPathOf(scope.folderWorkspaceId)
  }
  const id = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
  return splitWorktreeIdForFilesystem(id)?.worktreePath || null
}

/** Null when there is no report, or it is relative and the worker's folder is unknown. */
export function absoluteReportPath(
  reportPath: string | null | undefined,
  workspaceId: string | null | undefined
): string | null {
  if (!reportPath || isAbsolute(reportPath)) {
    return reportPath || null
  }
  const root = workspaceId ? rootOf(workspaceId) : null
  if (!root) {
    return null
  }
  // A Windows worker's folder keeps its own separators on any host.
  return (posix.isAbsolute(root) ? posix : win32).join(root, reportPath)
}
