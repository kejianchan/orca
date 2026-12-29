// 项目验收设置的保存、删除，以及按登记认项目。
import { randomBytes } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
  ERP_DOCS,
  ERP_DOCS_CASES_DIR,
  FIELD_LABELS,
  HTTP_URL,
  PROJECT_FIELDS,
  emptyDraft,
  formatProblem,
  normalizeCasesDir,
  normalizeEvidenceDir,
  type ProjectField
} from '../domain/acceptance-project'
import { parseAcceptanceRef } from '../domain/acceptance'
import type { EvidencePlaces } from '../domain/evidence-note'
import type { AcceptanceProject, AcceptanceProjectDraft, AcceptanceRef } from '../domain/task-model'
import {
  ProjectsCorruptError,
  readProjects,
  updateProjects
} from '../storage/acceptance-project-store'
import { AcceptanceError } from './acceptance-error'
import { isRecord } from '../type-guards'
import {
  canonical,
  expandHome,
  hasDirectory,
  hasObject,
  isDirectory,
  isGitRepo,
  isWithin
} from './acceptance-paths'

const invalid = (field: ProjectField, reason: string): AcceptanceError =>
  new AcceptanceError('invalid', `${FIELD_LABELS[field]}：${reason}`)

export async function withProjects<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof ProjectsCorruptError) {
      throw new AcceptanceError('projects_corrupt', error.message)
    }
    throw error
  }
}

function absolute(field: ProjectField, path: string): string {
  const expanded = expandHome(path)
  if (!isAbsolute(expanded)) {
    throw invalid(field, '应为绝对路径（可用 ~ 开头）')
  }
  return resolve(expanded)
}

async function isReadableFile(path: string): Promise<boolean> {
  try {
    // 只确认能打开，内容不读进插件。
    if (!(await stat(path)).isFile()) {
      return false
    }
    await (await open(path, 'r')).close()
    return true
  } catch {
    return false
  }
}

async function checkProject(input: unknown): Promise<AcceptanceProjectDraft> {
  const record: Record<string, unknown> = isRecord(input)
    ? {
        ...input,
        casesDir: normalizeCasesDir(input.casesDir),
        evidenceDir: normalizeEvidenceDir(input.evidenceDir)
      }
    : {}
  const problem = formatProblem(isRecord(input) ? record : input)
  if (problem) {
    throw new AcceptanceError('invalid', problem)
  }
  const draft = emptyDraft()
  for (const field of PROJECT_FIELDS) {
    // formatProblem 已确认每项都是非空字符串。
    draft[field] = String(record[field])
  }
  draft.root = absolute('root', draft.root)
  draft.qaPath = absolute('qaPath', draft.qaPath)
  draft.envFile = absolute('envFile', draft.envFile)
  if (draft.evidenceDir) {
    // 可以还不存在：第一次验收时由验收脚本建。
    draft.evidenceDir = absolute('evidenceDir', draft.evidenceDir)
    const found = await stat(draft.evidenceDir).catch(() => null)
    if (found && !found.isDirectory()) {
      throw invalid('evidenceDir', '这个路径已存在但不是目录')
    }
  }
  for (const field of ['root', 'qaPath'] as const) {
    if (!(await isDirectory(draft[field]))) {
      throw invalid(field, '目录不存在')
    }
  }
  if (!(await isGitRepo(draft.qaPath))) {
    throw invalid('qaPath', '不是 git 仓库')
  }
  if (!(await isReadableFile(draft.envFile))) {
    throw invalid('envFile', '文件不存在或读不了')
  }
  const erpDocs = draft.qaName === ERP_DOCS
  if (erpDocs && draft.casesDir !== ERP_DOCS_CASES_DIR) {
    throw invalid('casesDir', `erp-docs 的用例目录须为 ${ERP_DOCS_CASES_DIR}（验收脚本的规定）`)
  }
  if (!(await hasDirectory(draft.qaPath, draft.casesDir))) {
    throw invalid('casesDir', `用例仓库当前提交里没有 ${draft.casesDir} 这个目录`)
  }
  if (!erpDocs) {
    // 与用例目录同级的 envs/；默认目录即仓库根下的 envs/。
    const parent = draft.casesDir.split('/').slice(0, -1)
    const file = [...parent, 'envs', `${draft.profile}.json`].join('/')
    if (!(await hasObject(draft.qaPath, `HEAD:${file}`))) {
      throw invalid('profile', `用例仓库当前提交里没有 ${file}`)
    }
  }
  if (!HTTP_URL.test(draft.runnerSource)) {
    draft.runnerSource = absolute('runnerSource', draft.runnerSource)
    if (!(await isGitRepo(draft.runnerSource))) {
      throw invalid('runnerSource', '不是 git 仓库')
    }
    if (!(await hasObject(draft.runnerSource, `${draft.runnerSha}^{commit}`))) {
      throw invalid('runnerSha', '验收脚本仓库里没有这个提交')
    }
    // erp-docs 的环境配置随验收脚本走；脚本是网址时查不了，放行。
    const file = `qa/automation/scripts/envs/${draft.profile}.json`
    if (erpDocs && !(await hasObject(draft.runnerSource, `${draft.runnerSha}:${file}`))) {
      throw invalid('profile', `验收脚本里没有 ${file}`)
    }
  }
  return draft
}

/** 有效证据目录：填了用填的，没填用项目根目录下的 .qa/evidence（默认值不写进设置文件）。 */
export const evidenceDirOf = ({ root, evidenceDir }: AcceptanceProject): string =>
  evidenceDir || join(root, '.qa', 'evidence')

let saves = 0

/** 本进程保存过几次项目设置；清单缓存据此作废。 */
export const settingsRevision = (): number => saves

const notFound = (): AcceptanceError =>
  new AcceptanceError('not_found', '找不到这个项目设置，可能已被删除')

export async function saveProject(
  dataDir: string,
  input: { id?: string; project: unknown }
): Promise<AcceptanceProject> {
  const draft = await checkProject(input.project)
  const root = await canonical(draft.root)
  const result = await withProjects(() =>
    updateProjects(dataDir, async (projects) => {
      if (input.id !== undefined && !projects.some((item) => item.id === input.id)) {
        throw notFound()
      }
      for (const other of projects) {
        if (other.id !== input.id && (await canonical(other.root)) === root) {
          throw invalid('root', '这个目录已经有项目设置')
        }
      }
      const saved: AcceptanceProject = {
        id: input.id ?? `proj-${randomBytes(6).toString('hex')}`,
        ...draft,
        updatedAt: new Date().toISOString()
      }
      return {
        projects:
          input.id === undefined
            ? [...projects, saved]
            : projects.map((item) => (item.id === saved.id ? saved : item)),
        result: saved
      }
    })
  )
  saves += 1
  return result
}

export async function removeProject(dataDir: string, id: string): Promise<{ ok: true }> {
  return withProjects(() =>
    updateProjects(dataDir, async (projects) => {
      const rest = projects.filter((item) => item.id !== id)
      if (rest.length === projects.length) {
        throw notFound()
      }
      return { projects: rest, result: { ok: true as const } }
    })
  )
}

/** 有 workdir 取包含它的最深根目录；旧登记只在用例仓库名唯一时认。 */
export async function findProject(
  dataDir: string,
  acceptance: AcceptanceRef,
  qaName: string
): Promise<AcceptanceProject> {
  const projects = await withProjects(() => readProjects(dataDir))
  const unset = (reason: string): AcceptanceError =>
    new AcceptanceError(
      'project_unset',
      `还没有设置这个项目的验收，请先到「验收设置」填写。${reason}`
    )
  const { workdir } = acceptance
  if (workdir === undefined) {
    const named = projects.filter((item) => item.qaName === qaName)
    if (named.length !== 1) {
      throw unset(
        named.length === 0
          ? `没有使用用例仓库 ${qaName} 的项目`
          : `有 ${named.length} 个项目使用用例仓库 ${qaName}，请让 Bot 在项目目录里重新登记`
      )
    }
    return named[0]
  }
  const dir = isAbsolute(workdir) ? await canonical(workdir) : ''
  const roots = await Promise.all(
    projects.map(async (project) => ({ project, root: await canonical(project.root) }))
  )
  const deepest = roots
    .filter(({ root }) => dir !== '' && isWithin(root, dir))
    .sort((a, b) => b.root.length - a.root.length)[0]
  if (!deepest) {
    throw unset(`没有项目的根目录包含 ${workdir}`)
  }
  if (deepest.project.qaName !== qaName) {
    throw new AcceptanceError(
      'project_mismatch',
      `登记的用例仓库与项目设置不一致：登记的是 ${qaName}，项目设置的是 ${deepest.project.qaName}`
    )
  }
  return deepest.project
}

/**
 * 消息里要写的证据目录。acceptances 是这条消息对应的登记：认出一个项目就只写它，
 * 一个都认不出列出全部有设置的项目；一个项目设置都没有、或设置读不出来时不写。
 */
export async function evidencePlaces(
  dataDir: string,
  acceptances: readonly (AcceptanceRef | null | undefined)[]
): Promise<EvidencePlaces> {
  const projects = await readProjects(dataDir).catch(() => [])
  const matched = new Map<string, AcceptanceProject>()
  for (const acceptance of acceptances) {
    const repo = acceptance && parseAcceptanceRef(acceptance.ref)?.repo
    // 对应不到项目按认不出处理。
    const project = repo ? await findProject(dataDir, acceptance, repo).catch(() => null) : null
    if (project) {
      matched.set(project.id, project)
    }
  }
  const found = [...matched.values()]
  return {
    list: found.length !== 1,
    projects: (found.length > 0 ? found : projects).map((project) => ({
      root: project.root,
      evidenceDir: evidenceDirOf(project)
    }))
  }
}
