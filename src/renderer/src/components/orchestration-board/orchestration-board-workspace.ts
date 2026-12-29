// Which Orca workspace each board conversation runs in, read from the renderer's workspace catalog only: a chat names
// its workspace, a terminal conversation is placed by its working directory. Nothing here is recorded.
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  aiVaultWorktreeCompactPath,
  createAiVaultSessionWorktreeResolver
} from '../../../../shared/ai-vault/session-display/ai-vault-session-worktree'
import type { AiVaultSessionOwnerRepo } from '../../../../shared/ai-vault/session-display/ai-vault-session-worktree-candidates'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import {
  normalizeWorkspaceSessionKeyToWorkspaceId,
  parseWorkspaceKey,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import { aiVaultSessionOwnerWorkspaces } from '../right-sidebar/ai-vault/session-list/ai-vault-session-worktree'
import { walkBoardNode, type BoardNode, type BoardRoot } from './orchestration-board-model'

/** A workspace as the board shows it, keyed `worktree:<id>` or `folder:<id>`. */
export type BoardWorkspaceInfo = {
  key: string
  name: string
  /** The repo or project group it belongs to. */
  projectName: string | null
  path: string | null
  comment: string
  archived: boolean
}

export type BoardWorkspaceCatalog = {
  byKey: ReadonlyMap<string, BoardWorkspaceInfo>
  /** Git worktrees and folder workspaces as cwd matching reads them. */
  owners: readonly Worktree[]
  repos: readonly AiVaultSessionOwnerRepo[]
}

/**
 * Where a board conversation runs. `key` null = its directory lies in no Orca workspace; `info` null with a key = the
 * workspace it names is no longer in the catalog (deleted, or on a host this window does not list).
 */
export type BoardNodeWorkspace = {
  key: string | null
  /** The workspace's name, else a short form of its path; null when nothing names it. */
  label: string | null
  path: string | null
  info: BoardWorkspaceInfo | null
}

/**
 * The one key both workspace id forms map to: a git worktree id (`repoId::path`, bare or `worktree:`-prefixed) becomes
 * `worktree:<id>`, a folder workspace stays `folder:<id>`; a teammate view key reads as the Home folder it shows.
 */
export function boardWorkspaceKey(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) {
    return null
  }
  return workspaceKeyOfRow(normalizeWorkspaceSessionKeyToWorkspaceId(physicalWorkspaceOf(value)))
}

function lastPathPart(path: string): string {
  return aiVaultWorktreeCompactPath(path).split('/').at(-1) ?? path
}

export function buildBoardWorkspaceCatalog(args: {
  worktrees: readonly Worktree[]
  folders: readonly FolderWorkspace[]
  repos: readonly Repo[]
  projectGroups: readonly ProjectGroup[]
}): BoardWorkspaceCatalog {
  const repoNames = new Map(args.repos.map((repo) => [repo.id, repo.displayName]))
  const groupNames = new Map(args.projectGroups.map((group) => [group.id, group.name]))
  const byKey = new Map<string, BoardWorkspaceInfo>()
  for (const worktree of args.worktrees) {
    const key = boardWorkspaceKey(worktree.id)
    if (!key || byKey.has(key)) {
      continue
    }
    byKey.set(key, {
      key,
      name: worktree.displayName.trim() || lastPathPart(worktree.path),
      projectName: repoNames.get(worktree.repoId) ?? null,
      path: worktree.path,
      comment: worktree.comment,
      archived: worktree.isArchived
    })
  }
  for (const folder of args.folders) {
    const key = boardWorkspaceKey(`folder:${folder.id}`)
    if (!key || byKey.has(key)) {
      continue
    }
    byKey.set(key, {
      key,
      name: folder.name.trim() || lastPathPart(folder.folderPath),
      projectName: groupNames.get(folder.projectGroupId) ?? null,
      path: folder.folderPath,
      comment: folder.comment,
      archived: folder.isArchived
    })
  }
  return {
    byKey,
    owners: aiVaultSessionOwnerWorkspaces(args.worktrees, args.folders, null),
    repos: args.repos
  }
}

/** The path a git worktree id carries (`repoId::path`); a folder workspace id carries none. */
function pathOfWorkspaceKey(key: string): string | null {
  const scope = parseWorkspaceKey(key)
  if (scope?.type !== 'worktree') {
    return null
  }
  const at = scope.worktreeId.indexOf('::')
  return at === -1 ? null : scope.worktreeId.slice(at + 2) || null
}

function workspaceByKey(key: string, catalog: BoardWorkspaceCatalog): BoardNodeWorkspace {
  const info = catalog.byKey.get(key) ?? null
  if (info) {
    return { key, label: info.name, path: info.path, info }
  }
  const path = pathOfWorkspaceKey(key)
  return { key, label: path ? lastPathPart(path) : null, path, info: null }
}

/** The workspace a conversation names itself: its chat's, or the chat it dispatched from (which survives /clear). */
/**
 * The workspace a conversation is named in: where its dispatch record says the worker ran (kept for good, so it
 * survives /clear and Session History forgetting it), else its chat's, else the chat it dispatched from.
 */
function namedWorkspace(node: BoardNode): string | null {
  return (
    node.latest?.childWorkspaceId ??
    node.session?.structuredSession?.workspaceId ??
    node.coordinatorChat?.workspaceId ??
    null
  )
}

/**
 * Per board node id, where it runs: the workspace its record or chat names, else the workspace whose folder holds its
 * working directory (the longest match, so a branch folder registered as its own workspace wins over its parent).
 * Workspaces sharing that folder are told apart by where the conversation dispatched from, else by the pane holding
 * it; with neither, only the directory is shown. A node with no workspace and no directory is absent.
 */
export function resolveBoardWorkspaces(
  roots: readonly BoardRoot[],
  catalog: BoardWorkspaceCatalog,
  paneOwnerWorkspaceId?: (session: AiVaultSession) => string | null
): Map<string, BoardNodeWorkspace> {
  const out = new Map<string, BoardNodeWorkspace>()
  const byCwd: { nodeId: string; session: AiVaultSession; dispatchedFrom?: string }[] = []
  for (const root of roots) {
    walkBoardNode(root.node, (node) => {
      const key = boardWorkspaceKey(namedWorkspace(node))
      if (key) {
        out.set(node.id, workspaceByKey(key, catalog))
      } else if (node.session?.cwd?.trim()) {
        const dispatchedFrom = node.children
          .map((child) => child.latest?.parentWorkspaceId)
          .findLast(Boolean)
        byCwd.push({ nodeId: node.id, session: node.session, dispatchedFrom })
      }
    })
  }
  if (byCwd.length === 0) {
    return out
  }
  const resolveWorktree = createAiVaultSessionWorktreeResolver({
    repos: catalog.repos,
    worktrees: catalog.owners
  })
  for (const { nodeId, session, dispatchedFrom } of byCwd) {
    const owner = dispatchedFrom
      ? normalizeWorkspaceSessionKeyToWorkspaceId(physicalWorkspaceOf(dispatchedFrom))
      : paneOwnerWorkspaceId?.(session)
    const key = boardWorkspaceKey(resolveWorktree(session, owner)?.worktreeId)
    if (key) {
      out.set(nodeId, workspaceByKey(key, catalog))
      continue
    }
    const cwd = session.cwd!.trim()
    out.set(nodeId, {
      key: null,
      label: aiVaultWorktreeCompactPath(cwd),
      path: cwd,
      info: null
    })
  }
  return out
}
