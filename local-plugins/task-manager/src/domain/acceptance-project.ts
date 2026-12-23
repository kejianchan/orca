// 项目验收设置的字段与格式校验。纯函数。
import type { AcceptanceProject, AcceptanceProjectDraft } from './task-model'
import { isRecord } from '../type-guards'

export const PROJECT_FIELDS = [
  'root',
  'qaName',
  'qaPath',
  'profile',
  'envFile',
  'runnerSource',
  'runnerSha'
] as const

export type ProjectField = (typeof PROJECT_FIELDS)[number]

export const FIELD_LABELS: Record<ProjectField, string> = {
  root: '项目根目录',
  qaName: '用例仓库名',
  qaPath: '用例仓库位置',
  profile: '环境配置名',
  envFile: '环境变量文件',
  runnerSource: '验收脚本仓库',
  runnerSha: '验收脚本版本'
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
  profile: '',
  envFile: '',
  runnerSource: '',
  runnerSha: ''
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
    if (typeof value !== 'string' || value === '') {
      return `${FIELD_LABELS[field]}：请填写`
    }
    if (CONTROL.test(value)) {
      return `${FIELD_LABELS[field]}：不能包含换行等控制字符`
    }
  }
  for (const field of ['qaName', 'profile'] as const) {
    if (!NAME.test(String(draft[field]))) {
      return `${FIELD_LABELS[field]}：只能用小写字母、数字、-、_，且以字母或数字开头`
    }
  }
  return SHA.test(String(draft.runnerSha))
    ? ''
    : `${FIELD_LABELS.runnerSha}：应为 40 位小写十六进制提交号`
}

export function isStoredProject(value: unknown): value is AcceptanceProject {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.updatedAt === 'string' &&
    formatProblem(value) === ''
  )
}
