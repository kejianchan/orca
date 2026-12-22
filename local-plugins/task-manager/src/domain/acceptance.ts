// 验收：登记内容校验、终端命令拼装、结果匹配。纯函数。bin/task.mjs 有同样的格式校验。
import { shellQuote } from './assign-message'
import type { AcceptanceRef, AcceptanceResult } from './task-model'
import { isRecord } from '../type-guards'

// 名称以小写字母或数字开头；用例名与 Runner 一致，不允许下划线。
const REF = /^([a-z0-9][a-z0-9_-]*)@([0-9a-f]{40}):cases\/([a-z0-9][a-z0-9-]*)$/
const PRODUCT = /^[a-z0-9][a-z0-9_-]*=[0-9a-f]{40}$/
const SHA = /^[0-9a-f]{40}$/

export type ParsedRef = { repo: string; sha: string; caseName: string }

export function parseAcceptanceRef(ref: string): ParsedRef | null {
  const match = REF.exec(ref)
  return match ? { repo: match[1], sha: match[2], caseName: match[3] } : null
}

/** 整条登记都合格才返回解析结果。 */
export function checkAcceptance(acceptance: AcceptanceRef): ParsedRef | null {
  const { ref, products } = acceptance
  const valid =
    products.length >= 1 &&
    products.length <= 5 &&
    products.every((product) => PRODUCT.test(product))
  return valid ? parseAcceptanceRef(ref) : null
}

export type RunnerConfig = {
  source: string
  sha: string
  worktree: string
  qaRepos: Record<string, { profile: string; envFile: string }>
}

/** 有控制字符的值进不了终端命令。 */
function isText(value: unknown): value is string {
  // oxlint-disable-next-line no-control-regex -- 正是要拒绝控制字符
  return typeof value === 'string' && value !== '' && !/[\u0000-\u001f\u007f]/.test(value)
}

export function parseRunnerConfig(
  raw: unknown
): { ok: true; config: RunnerConfig } | { ok: false; reason: string } {
  const bad = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })
  if (!isRecord(raw)) {
    return bad('内容不是 JSON 对象')
  }
  const { source, sha, worktree, qaRepos } = raw
  if (!isText(source) || !/^(\/|[A-Za-z]:[\\/]|https?:\/\/)/.test(source)) {
    return bad('source 应为本地绝对路径或 http(s) 地址')
  }
  if (!isText(sha) || !SHA.test(sha)) {
    return bad('sha 应为 40 位小写十六进制')
  }
  if (!isText(worktree)) {
    return bad('缺少 worktree')
  }
  if (!isRecord(qaRepos)) {
    return bad('缺少 qaRepos')
  }
  const repos: RunnerConfig['qaRepos'] = {}
  for (const [name, entry] of Object.entries(qaRepos)) {
    if (!isRecord(entry) || !isText(entry.profile) || !isText(entry.envFile)) {
      return bad(`qaRepos.${name} 应包含 profile 和 envFile`)
    }
    repos[name] = { profile: entry.profile, envFile: entry.envFile }
  }
  return { ok: true, config: { source, sha, worktree, qaRepos: repos } }
}

/** 克隆固定版本的 Runner 到临时目录后执行；所有取值单引号转义。 */
export function buildRunnerCommand(
  config: RunnerConfig,
  acceptance: AcceptanceRef,
  repo: { profile: string; envFile: string }
): string {
  const q = shellQuote
  return [
    'dir=$(mktemp -d)',
    `git clone --quiet --no-checkout -- ${q(config.source)} "$dir/runner"`,
    `git -C "$dir/runner" checkout --quiet --detach ${q(config.sha)}`,
    [
      'node "$dir/runner/qa/automation/scripts/accept.mjs" run',
      `--acceptance-ref ${q(acceptance.ref)}`,
      ...acceptance.products.map((product) => `--product ${q(product)}`),
      `--profile ${q(repo.profile)}`,
      `--env-file ${q(repo.envFile)}`
    ].join(' ')
  ].join(' && ')
}

/** 一份 result.json；local = 来自 _local 目录。 */
export type ResultFile = { json: unknown; local: boolean; dir: string }

function productsOf(raw: unknown): string[] {
  return (Array.isArray(raw) ? raw : []).map((item: unknown) =>
    isRecord(item) ? `${item.repo}=${item.sha}` : ''
  )
}

function sameProducts(raw: unknown, products: readonly string[]): boolean {
  const found = productsOf(raw).sort()
  return (
    found.length === products.length &&
    [...products].sort().every((product, index) => found[index] === product)
  )
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const count = (value: unknown): number => (typeof value === 'number' ? value : 0)

function reasonLines(list: unknown): string[] {
  return (Array.isArray(list) ? list : []).map((item: unknown) =>
    isRecord(item) ? `${text(item.code)}: ${text(item.detail)}` : text(item)
  )
}

function toResult(file: ResultFile, acceptance: AcceptanceRef): AcceptanceResult | null {
  const { json } = file
  if (
    !isRecord(json) ||
    json.acceptance_ref !== acceptance.ref ||
    !sameProducts(json.product_commits, acceptance.products)
  ) {
    return null
  }
  const status = file.local ? 'LOCAL_ADVISORY' : json.final_status
  if (
    status !== 'PASS' &&
    status !== 'FAIL' &&
    status !== 'BLOCKED' &&
    status !== 'LOCAL_ADVISORY'
  ) {
    return null
  }
  const counts = isRecord(json.counts) ? json.counts : {}
  return {
    // 与结果文件里的值一致（上面已逐项核对过）。
    ref: acceptance.ref,
    products: productsOf(json.product_commits),
    status,
    passed: count(counts.passed),
    failed: count(counts.failed),
    expected: count(counts.expected),
    reasons: [...reasonLines(json.blockers), ...reasonLines(json.fail_reasons)].slice(0, 5),
    runId: text(json.run_id),
    finishedAt: text(json.finished_at),
    evidenceDir: text(json.evidence_dir) || file.dir
  }
}

/** 引用与产品提交完全一致的结果里取最新；权威结果优先于本地自测。 */
export function matchResult(
  acceptance: AcceptanceRef,
  files: readonly ResultFile[]
): AcceptanceResult | undefined {
  const matched = files
    .map((file) => toResult(file, acceptance))
    .filter((result): result is AcceptanceResult => result !== null)
    .sort((a, b) => (Date.parse(b.finishedAt) || 0) - (Date.parse(a.finishedAt) || 0))
  return matched.find((result) => result.status !== 'LOCAL_ADVISORY') ?? matched[0]
}
