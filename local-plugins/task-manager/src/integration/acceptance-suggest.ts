// 项目设置的建议值：只供面板预填。旧的 ~/.qa 配置只在这里读。
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  DEFAULT_CASES_DIR,
  ERP_DOCS,
  ERP_DOCS_CASES_DIR,
  NAME,
  emptyDraft,
  isPlainText
} from '../domain/acceptance-project'
import type { AcceptanceProject, AcceptanceProjectDraft } from '../domain/task-model'
import { readProjects } from '../storage/acceptance-project-store'
import { isRecord } from '../type-guards'
import { AcceptanceError } from './acceptance-error'
import { canonical, expandHome, git, isDirectory, isGitRepo } from './acceptance-paths'
import { withProjects } from './acceptance-projects'
import { readJson } from './acceptance-runs'

export const QA_DIR_ENV = 'ORCA_TASK_MANAGER_QA_DIR'

const qaDir = (): string => process.env[QA_DIR_ENV] || join(homedir(), '.qa')
const text = (value: unknown): string => (isPlainText(value) ? value : '')
const field = (value: unknown, name: string): unknown =>
  isRecord(value) && Object.hasOwn(value, name) ? value[name] : undefined

type Legacy = { repos: Map<string, string>; runner: unknown }

async function readLegacy(): Promise<Legacy> {
  const registry = await readJson(join(qaDir(), 'repos.json'))
  const repos = new Map<string, string>()
  for (const [name, entry] of Object.entries(isRecord(registry) ? registry : {})) {
    const path = text(isRecord(entry) ? entry.path : entry)
    if (NAME.test(name) && path) {
      repos.set(name, resolve(expandHome(path)))
    }
  }
  return { repos, runner: await readJson(join(qaDir(), 'runner.json')) }
}

async function onlyProfile(qaPath: string): Promise<string> {
  const listed = await git(qaPath, ['ls-tree', '--name-only', 'HEAD', 'envs/']).catch(() => '')
  const names = listed
    .split('\n')
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice('envs/'.length, -'.json'.length))
    .filter((name) => NAME.test(name))
  return names.length === 1 ? names[0] : ''
}

/** 补上与用例仓库名有关的值和验收脚本位置。 */
async function complete(
  draft: AcceptanceProjectDraft,
  legacy: Legacy,
  projects: readonly AcceptanceProject[]
): Promise<AcceptanceProjectDraft> {
  const entry = field(field(legacy.runner, 'qaRepos'), draft.qaName)
  const source = text(field(legacy.runner, 'source'))
  const sha = text(field(legacy.runner, 'sha'))
  const root = draft.root && (await canonical(draft.root))
  const others: AcceptanceProject[] = []
  for (const project of projects) {
    if ((await canonical(project.root)) !== root) {
      others.push(project)
    }
  }
  const recent = others.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  const runner =
    (source && sha) || !recent
      ? { runnerSource: source, runnerSha: sha }
      : { runnerSource: recent.runnerSource, runnerSha: recent.runnerSha }
  return {
    ...draft,
    ...runner,
    casesDir: draft.qaName === ERP_DOCS ? ERP_DOCS_CASES_DIR : DEFAULT_CASES_DIR,
    profile: text(field(entry, 'profile')) || (draft.qaPath && (await onlyProfile(draft.qaPath))),
    envFile: text(field(entry, 'envFile'))
  }
}

async function draftFor(
  root: string,
  refRepo: string,
  projects: readonly AcceptanceProject[]
): Promise<AcceptanceProjectDraft> {
  const legacy = await readLegacy()
  const candidate = root && join(root, '.qa')
  const qaPath = candidate && (await isGitRepo(candidate)) ? candidate : ''
  let qaName = ''
  if (qaPath) {
    const target = await canonical(qaPath)
    for (const [name, path] of legacy.repos) {
      if ((await canonical(path)) === target) {
        qaName = name
        break
      }
    }
  }
  return complete({ ...emptyDraft(), root, qaPath, qaName: qaName || refRepo }, legacy, projects)
}

/** 向上找最近的带 .qa 的一层；~/.qa 是旧配置目录，不算项目标记。 */
async function projectRootOf(workdir: string): Promise<string> {
  const skipped = await Promise.all([canonical(qaDir()), canonical(join(homedir(), '.qa'))])
  for (let dir = workdir; ; dir = dirname(dir)) {
    const marker = join(dir, '.qa')
    if ((await isDirectory(marker)) && !skipped.includes(await canonical(marker))) {
      return dir
    }
    if (dirname(dir) === dir) {
      return workdir
    }
  }
}

/** 设置文件损坏不影响识别：只是拿不到其他项目的值。 */
const savedProjects = (dataDir: string): Promise<AcceptanceProject[]> =>
  readProjects(dataDir).catch(() => [])

export async function detectFromRoot(
  dataDir: string,
  root: unknown
): Promise<AcceptanceProjectDraft> {
  const expanded = isPlainText(root) ? expandHome(root) : ''
  if (!isAbsolute(expanded)) {
    throw new AcceptanceError('invalid', '项目根目录：应为绝对路径（可用 ~ 开头）')
  }
  return draftFor(resolve(expanded), '', await savedProjects(dataDir))
}

/** 只凭旧 repos.json 里的仓库位置得出的建议值。 */
async function draftFromLegacy(
  qaName: string,
  legacy: Legacy,
  projects: readonly AcceptanceProject[]
): Promise<AcceptanceProjectDraft> {
  const path = legacy.repos.get(qaName) ?? ''
  const root = basename(path) === '.qa' ? dirname(path) : ''
  const qaPath = path && (await isGitRepo(path)) ? path : ''
  return complete({ ...emptyDraft(), root, qaName, qaPath }, legacy, projects)
}

export async function detectFromRegistration(
  dataDir: string,
  workdir: string | undefined,
  refRepo: string
): Promise<AcceptanceProjectDraft> {
  const projects = await savedProjects(dataDir)
  return workdir && isAbsolute(workdir)
    ? draftFor(await projectRootOf(resolve(workdir)), refRepo, projects)
    : draftFromLegacy(refRepo, await readLegacy(), projects)
}

/** 旧配置里有、还没保存过的项目。 */
async function legacySuggestions(
  projects: readonly AcceptanceProject[]
): Promise<AcceptanceProjectDraft[]> {
  const legacy = await readLegacy()
  const listed = field(legacy.runner, 'qaRepos')
  const names = Object.keys(isRecord(listed) ? listed : {}).filter((name) => NAME.test(name))
  const savedPaths = await Promise.all(projects.map((project) => canonical(project.qaPath)))
  const suggestions: AcceptanceProjectDraft[] = []
  for (const qaName of names) {
    const path = legacy.repos.get(qaName) ?? ''
    const saved = path
      ? savedPaths.includes(await canonical(path))
      : projects.some((project) => project.qaName === qaName)
    if (saved) {
      continue
    }
    suggestions.push(await draftFromLegacy(qaName, legacy, projects))
  }
  return suggestions
}

export async function listProjects(dataDir: string): Promise<{
  projects: AcceptanceProject[]
  suggestions: AcceptanceProjectDraft[]
  /** 主目录，面板据此按 `~` 显示。 */
  home: string
  error?: string
}> {
  const home = homedir()
  try {
    const projects = await withProjects(() => readProjects(dataDir))
    return { projects, suggestions: await legacySuggestions(projects), home }
  } catch (error) {
    if (error instanceof AcceptanceError && error.code === 'projects_corrupt') {
      return { projects: [], suggestions: [], home, error: error.message }
    }
    throw error
  }
}
