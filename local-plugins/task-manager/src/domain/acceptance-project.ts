// 项目验收设置的字段与格式校验。纯函数。
import type { AcceptanceProject, AcceptanceProjectDraft } from './task-model'
import { isRecord } from '../type-guards'

export const PROJECT_FIELDS = [
  'root',
  'qaName',
  'qaPath',
  'casesDir',
  'profile',
  'envFile',
  'runnerSource',
  'runnerSha',
  'evidenceDir'
] as const

export type ProjectField = (typeof PROJECT_FIELDS)[number]

export const FIELD_LABELS: Record<ProjectField, string> = {
  root: '项目根目录',
  qaName: '用例仓库名',
  qaPath: '用例仓库位置',
  casesDir: '用例目录',
  profile: '环境配置名',
  envFile: '环境变量文件',
  runnerSource: '验收脚本仓库',
  runnerSha: '验收脚本版本',
  evidenceDir: '证据目录'
}

export const DEFAULT_CASES_DIR = 'cases'
/** erp-docs 的验收脚本只认这一个目录。 */
export const ERP_DOCS = 'erp-docs'
export const ERP_DOCS_CASES_DIR = 'qa/automation/cases'
/** 读不到清单时的提示句；面板靠它给出「查看设置」。 */
export const CASES_DIR_HINT = '请核对「验收设置」里的用例目录'

/** 保存前整理填写值：去首尾空白和末尾的 `/`，留空按默认。非字符串原样交给检查。 */
export function normalizeCasesDir(value: unknown): unknown {
  if (value !== undefined && typeof value !== 'string') {
    return value
  }
  // 只有 `/` 时保留，让检查按绝对路径报错。
  return (value ?? '').trim().replace(/(?<=[^/])\/+$/, '') || DEFAULT_CASES_DIR
}

/** 保存前整理填写值：去首尾空白；没带这一项等于没填。非字符串原样交给检查。 */
export function normalizeEvidenceDir(value: unknown): unknown {
  if (value === undefined) {
    return ''
  }
  return typeof value === 'string' ? value.trim() : value
}

/** 只看写法的问题；没问题返回空串。 */
function casesDirProblem(dir: string): string {
  const levels = dir.split('/')
  if (/^[/~]/.test(dir) || levels.some((level) => ['', '.', '..'].includes(level))) {
    return '只能填用例仓库里的相对目录，不能以 / 或 ~ 开头，也不能包含 ..'
  }
  if (!levels.every((level) => /^[a-z0-9._-]+$/.test(level))) {
    return '只能用小写字母、数字、.、_、-，各级用 / 分隔'
  }
  return levels.at(-1) === DEFAULT_CASES_DIR ? '' : '最后一级须为 cases，例如 qa/automation/cases'
}

export const NAME = /^[a-z0-9][a-z0-9_-]*$/
const SHA = /^[0-9a-f]{40}$/
export const HTTP_URL = /^https?:\/\/[^\s/]+/i
// oxlint-disable-next-line no-control-regex -- 正是要拒绝控制字符
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

export const emptyDraft = (): AcceptanceProjectDraft => ({
  root: '',
  qaName: '',
  qaPath: '',
  casesDir: '',
  profile: '',
  envFile: '',
  runnerSource: '',
  runnerSha: '',
  evidenceDir: ''
})

export const isPlainText = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !CONTROL.test(value)

/** 与磁盘无关的问题（缺项、控制字符、名称与版本格式）；没问题返回空串。 */
export function formatProblem(draft: unknown): string {
  if (!isRecord(draft)) {
    return '请填写项目设置'
  }
  for (const field of PROJECT_FIELDS) {
    const value = draft[field]
    // 用例目录的内容由 casesDirProblem 按自己的顺序报；证据目录可以不填。
    const optional = field === 'casesDir' || field === 'evidenceDir'
    if (typeof value !== 'string' || (value === '' && !optional)) {
      return `${FIELD_LABELS[field]}：请填写`
    }
    if (field !== 'casesDir' && CONTROL.test(value)) {
      return `${FIELD_LABELS[field]}：不能包含换行等控制字符`
    }
  }
  for (const field of ['qaName', 'profile'] as const) {
    if (!NAME.test(String(draft[field]))) {
      return `${FIELD_LABELS[field]}：只能用小写字母、数字、-、_，且以字母或数字开头`
    }
  }
  const casesDir = casesDirProblem(String(draft.casesDir))
  if (casesDir) {
    return `${FIELD_LABELS.casesDir}：${casesDir}`
  }
  return SHA.test(String(draft.runnerSha))
    ? ''
    : `${FIELD_LABELS.runnerSha}：应为 40 位小写十六进制提交号`
}

/** 0.12.0 及之前存的项目没有用例目录，0.25.4 及之前的没有证据目录。 */
export type StoredProject = Omit<AcceptanceProject, 'casesDir' | 'evidenceDir'> & {
  casesDir?: string
  evidenceDir?: string
}

export function isStoredProject(value: unknown): value is StoredProject {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.updatedAt === 'string' &&
    formatProblem({ casesDir: DEFAULT_CASES_DIR, evidenceDir: '', ...value }) === ''
  )
}
