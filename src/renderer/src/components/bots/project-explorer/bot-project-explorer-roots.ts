// Which folders a bot's Project explorer starts from: the bound Project's registered members, folded so
// a member inside another (orca inside Chen) is a marked folder of its parent rather than a second root.
import { joinPath } from '@/lib/path'
import {
  isPathInsideOrEqual,
  relativePathInsideRoot,
  splitPathSegments
} from '../../../../../shared/file-access/cross-platform-path'
import type { Project } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'

export type BotProjectExplorerMember = {
  path: string
  label: string
  isGit: boolean
}

export type BotProjectExplorerLayout = {
  /** Top-level folders, each a member no other member contains. */
  roots: BotProjectExplorerMember[]
  /** Every registered member by path, roots included; git members carry the git mark. */
  members: BotProjectExplorerMember[]
  /** Members on another host or a remote repo, which this tree does not read. */
  hasRemoteMembers: boolean
}

type ProjectLike = Pick<Project, 'displayName' | 'members' | 'sourceRepoIds'>
type RepoLike = Pick<
  Repo,
  'id' | 'path' | 'displayName' | 'kind' | 'connectionId' | 'executionHostId'
>

function repoIsLocal(repo: RepoLike): boolean {
  return !repo.connectionId && (!repo.executionHostId || repo.executionHostId === 'local')
}

/** The registered members of a Project with a local path, deduplicated by path, in Project order. */
export function collectBotProjectExplorerMembers(
  project: ProjectLike,
  repos: readonly RepoLike[]
): { members: BotProjectExplorerMember[]; hasRemoteMembers: boolean } {
  const repoById = new Map(repos.map((repo) => [repo.id, repo]))
  const members: BotProjectExplorerMember[] = []
  let hasRemoteMembers = false
  const add = (member: BotProjectExplorerMember): void => {
    const existing = members.find((entry) => isSamePath(entry.path, member.path))
    if (existing) {
      existing.isGit = existing.isGit || member.isGit
      return
    }
    members.push(member)
  }
  if (project.members && project.members.length > 0) {
    for (const member of project.members) {
      const repo = member.repoId ? repoById.get(member.repoId) : undefined
      if (repo) {
        if (!repoIsLocal(repo)) {
          hasRemoteMembers = true
          continue
        }
        add({
          path: repo.path,
          label: member.displayName,
          isGit: member.kind === 'git' || repo.kind === 'git'
        })
        continue
      }
      if (!member.sourcePath) {
        continue
      }
      if (member.sourceHostId && member.sourceHostId !== 'local') {
        hasRemoteMembers = true
        continue
      }
      add({ path: member.sourcePath, label: member.displayName, isGit: member.kind === 'git' })
    }
  } else {
    for (const repoId of project.sourceRepoIds) {
      const repo = repoById.get(repoId)
      if (!repo) {
        continue
      }
      if (!repoIsLocal(repo)) {
        hasRemoteMembers = true
        continue
      }
      add({ path: repo.path, label: repo.displayName, isGit: repo.kind === 'git' })
    }
  }
  return { members, hasRemoteMembers }
}

export function buildBotProjectExplorerLayout(
  project: ProjectLike,
  repos: readonly RepoLike[]
): BotProjectExplorerLayout {
  const { members, hasRemoteMembers } = collectBotProjectExplorerMembers(project, repos)
  const roots = members.filter(
    (member) =>
      !members.some(
        (other) =>
          other !== member &&
          !isSamePath(other.path, member.path) &&
          isPathInsideOrEqual(other.path, member.path)
      )
  )
  return { roots, members, hasRemoteMembers }
}

export function isSamePath(a: string, b: string): boolean {
  return isPathInsideOrEqual(a, b) && isPathInsideOrEqual(b, a)
}

/** The root holding `target`, if any. */
export function findBotProjectExplorerRoot(
  roots: readonly BotProjectExplorerMember[],
  target: string
): BotProjectExplorerMember | null {
  return roots.find((root) => isPathInsideOrEqual(root.path, target)) ?? null
}

/** Folders from `rootPath` down to `target`, both included, as the tree names them; empty when outside. */
export function botProjectExplorerPathChain(rootPath: string, target: string): string[] {
  const relative = relativePathInsideRoot(rootPath, target)
  if (relative === null) {
    return []
  }
  const chain = [rootPath]
  let current = rootPath
  for (const segment of splitPathSegments(relative)) {
    current = joinPath(current, segment)
    chain.push(current)
  }
  return chain
}

/** A row's path relative to its root, or its own path when it is the root. */
export function botProjectExplorerRelativePath(rootPath: string, path: string): string {
  const relative = relativePathInsideRoot(rootPath, path)
  return relative === null || relative === '' ? path : relative
}
