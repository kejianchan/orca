// Which project a workspace belongs to, and which bot a project's review entries go to by default. One copy,
// shared by the Orchestration Board and `orca review-checklist list --project`.
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../file-access/cross-platform-path'
import type { ReviewBoardState } from './review-checklist-board'

export type ReviewProjectRepo = {
  id: string
  path: string
  displayName: string
  projectGroupId?: string | null
}
export type ReviewProjectGroup = { id: string; name: string }
export type ReviewProjectFolder = {
  id: string
  name: string
  folderPath: string
  projectGroupId?: string | null
}

export type ReviewProjectSources = {
  repos: readonly ReviewProjectRepo[]
  groups: readonly ReviewProjectGroup[]
  folders: readonly ReviewProjectFolder[]
}

export type ReviewProject = {
  /** `group:<id>`, `repo:<id>`, `folder:<id>` or `unregistered`. */
  key: string
  name: string
}

export const REVIEW_UNREGISTERED_PROJECT: ReviewProject = { key: 'unregistered', name: '未登记' }

type ParsedKey = { repoId: string | null; folderId: string | null; path: string | null }

/** A workspace key in relation-record form: `repoId::path` or `folder:<id>`. */
function parseWorkspaceKey(key: string): ParsedKey {
  if (key.startsWith('folder:')) {
    return { repoId: null, folderId: key.slice('folder:'.length), path: null }
  }
  const at = key.indexOf('::')
  return at === -1
    ? { repoId: null, folderId: null, path: null }
    : { repoId: key.slice(0, at), folderId: null, path: key.slice(at + 2) || null }
}

/** The repo whose path is the longest one strictly above `path`, ignoring `exceptRepoId`. */
function nearestParentRepo(
  repos: readonly ReviewProjectRepo[],
  path: string,
  exceptRepoId: string | null
): ReviewProjectRepo | null {
  const own = normalizeRuntimePathForComparison(path)
  let best: { repo: ReviewProjectRepo; length: number } | null = null
  for (const repo of repos) {
    if (repo.id === exceptRepoId) {
      continue
    }
    const candidate = normalizeRuntimePathForComparison(repo.path)
    if (candidate === own || !isPathInsideOrEqual(repo.path, path)) {
      continue
    }
    if (!best || candidate.length > best.length) {
      best = { repo, length: candidate.length }
    }
  }
  return best?.repo ?? null
}

/** Project group, else the nearest repo above the workspace's path, else its own repo or folder. */
export function reviewProjectOf(
  workspaceKey: string,
  sources: ReviewProjectSources
): ReviewProject {
  const parsed = parseWorkspaceKey(workspaceKey)
  const repo = parsed.repoId ? sources.repos.find((r) => r.id === parsed.repoId) : undefined
  const folder = parsed.folderId ? sources.folders.find((f) => f.id === parsed.folderId) : undefined
  const groupId = (repo ?? folder)?.projectGroupId
  const group = groupId ? sources.groups.find((g) => g.id === groupId) : undefined
  if (group) {
    return { key: `group:${group.id}`, name: group.name }
  }
  const path = folder?.folderPath ?? parsed.path
  const parent = path ? nearestParentRepo(sources.repos, path, repo?.id ?? null) : null
  if (parent) {
    return { key: `repo:${parent.id}`, name: parent.displayName }
  }
  if (repo) {
    return { key: `repo:${repo.id}`, name: repo.displayName }
  }
  if (folder) {
    return { key: `folder:${folder.id}`, name: folder.name }
  }
  return REVIEW_UNREGISTERED_PROJECT
}

export type ReviewProjectBot = { id: string; name: string; projectId?: string | null }

/** `Chen Bot` and `chen` name the same project. */
function bareBotName(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '').replace(/bot$/, '')
}

/**
 * The bot a project's entries go to unless the person picks another; null leaves it unselected. In order: a bot
 * bound to the project's repo, the bot the project's workspaces were last dispatched to, a bot named like the project.
 */
export function defaultReviewBotId(args: {
  project: ReviewProject
  bots: readonly ReviewProjectBot[]
  state: ReviewBoardState
  /** Every workspace key the project holds. */
  workspaceKeys: readonly string[]
}): string | null {
  const { project, bots, state, workspaceKeys } = args
  const repoIds = new Set<string>()
  if (project.key.startsWith('repo:')) {
    repoIds.add(project.key.slice('repo:'.length))
  }
  for (const key of workspaceKeys) {
    const { repoId } = parseWorkspaceKey(key)
    if (repoId) {
      repoIds.add(repoId)
    }
  }
  const bound = bots.find(
    (bot) => bot.projectId && repoIds.has(bot.projectId.replace(/^repo:/, ''))
  )
  if (bound) {
    return bound.id
  }
  const botIds = new Set(bots.map((bot) => bot.id))
  let latest: { at: number; botId: string } | null = null
  for (const key of workspaceKeys) {
    for (const record of Object.values(state[key] ?? {})) {
      for (const dispatch of record.dispatches) {
        if (
          dispatch.target.kind === 'bot' &&
          botIds.has(dispatch.target.botId) &&
          (!latest || dispatch.at > latest.at)
        ) {
          latest = { at: dispatch.at, botId: dispatch.target.botId }
        }
      }
    }
  }
  if (latest) {
    return latest.botId
  }
  const wanted = bareBotName(project.name)
  return (wanted && bots.find((bot) => bareBotName(bot.name) === wanted)?.id) || null
}
