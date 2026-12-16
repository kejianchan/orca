// Opens a checklist entry's `file:line` in the workspace's editor. A path the reviewer wrote in full (aliases already
// expanded) opens directly; a bare file name or a `.../`-shortened path is looked up among the workspace's files.
import { useAppStore } from '@/store/index'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { openLinkedFileInEditor } from '@/components/terminal-pane/links/files/terminal-file-link-editor-open'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { ReviewLocation } from '../../../../shared/session-relations/review-checklist'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'

function joinPath(root: string, relative: string): string {
  return `${root.replace(/[\\/]+$/, '')}/${relative.replace(/^[\\/]+/, '')}`
}

/** The tail a shortened path still pins down: `.../BillRepo.java` → `BillRepo.java`, `a/.../b/C.java` → `b/C.java`. */
export function reviewPathTail(path: string): string {
  const at = path.lastIndexOf('.../')
  return at === -1 ? path : path.slice(at + 4)
}

/** The workspace file a listed candidate set holds for the path: the one ending with its tail, shortest first. */
export function pickReviewCandidate(candidates: readonly string[], path: string): string | null {
  const tail = reviewPathTail(path).replace(/\\/g, '/')
  const matches = candidates
    .map((candidate) => candidate.replace(/\\/g, '/'))
    .filter((candidate) => candidate === tail || candidate.endsWith(`/${tail}`))
    .sort((a, b) => a.length - b.length)
  return matches[0] ?? null
}

export async function resolveReviewFile(
  root: string,
  location: ReviewLocation
): Promise<string | null> {
  const direct = location.path.includes('/') && !location.path.includes('...')
  if (direct) {
    const full = joinPath(root, location.path)
    if (await window.api.fs.pathExists({ filePath: full }).catch(() => false)) {
      return full
    }
  }
  const name = location.path.split('/').at(-1) ?? location.path
  const listed = await window.api.fs
    .listFiles({ rootPath: root, nameFilter: name, maxResults: 200 })
    .catch(() => [] as string[])
  const picked = pickReviewCandidate(listed, location.path)
  if (!picked) {
    return null
  }
  return picked.startsWith('/') ? picked : joinPath(root, picked)
}

/** The path under the workspace root, or the path itself when it lies elsewhere. */
export function reviewRelativePath(root: string, filePath: string): string {
  const base = root.replace(/[\\/]+$/, '')
  return filePath.startsWith(`${base}/`) ? filePath.slice(base.length + 1) : filePath
}

/** True once the file opened; false when the workspace has no path or no such file. */
export async function openReviewLocation(
  workspace: BoardWorkspaceInfo,
  location: ReviewLocation
): Promise<boolean> {
  const root = workspace.path
  const scope = parseWorkspaceKey(workspace.key)
  if (!root || !scope) {
    return false
  }
  const filePath = await resolveReviewFile(root, location)
  if (!filePath) {
    return false
  }
  const worktreeId = scope.type === 'worktree' ? scope.worktreeId : workspace.key
  activateAndRevealWorkspace(worktreeId)
  useAppStore.getState().setActiveView('terminal')
  const relativePath = reviewRelativePath(root, filePath)
  openLinkedFileInEditor(
    { filePath, relativePath, worktreeId },
    null,
    { line: location.line, column: null },
    () => true
  )
  return true
}
