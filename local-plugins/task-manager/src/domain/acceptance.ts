// 验收：登记内容校验、结果匹配。纯函数。bin/task.mjs 有同样的格式校验。
import { reasonLines } from './acceptance-run'
import type { AcceptanceRef, AcceptanceResult, AcceptanceRun } from './task-model'
import { isRecord } from '../type-guards'

// 名称以小写字母或数字开头；用例名与 Runner 一致，不允许下划线。
const REF = /^([a-z0-9][a-z0-9_-]*)@([0-9a-f]{40}):cases\/([a-z0-9][a-z0-9-]*)$/
const PRODUCT = /^[a-z0-9][a-z0-9_-]*=[0-9a-f]{40}$/

export type ParsedRef = { repo: string; sha: string; caseName: string }

export function parseAcceptanceRef(ref: string): ParsedRef | null {
  const match = REF.exec(ref)
  return match ? { repo: match[1], sha: match[2], caseName: match[3] } : null
}

/** 调用验收脚本用的完整写法：登记的 `cases/` 换成项目设置的用例目录。 */
export const refIn = (casesDir: string, { repo, sha, caseName }: ParsedRef): string =>
  `${repo}@${sha}:${casesDir}/${caseName}`

/** 去掉 `cases/` 前面的上级目录，得到登记用的写法。bin/task-gate.mjs 有同样的一份。 */
export const shortRef = (ref: string): string =>
  ref.replace(/^([^:]*:)(?:[a-z0-9._-]+\/)+(?=cases\/[a-z0-9][a-z0-9-]*$)/, '$1')

/** 整条登记都合格才返回解析结果。 */
export function checkAcceptance(acceptance: AcceptanceRef): ParsedRef | null {
  const { ref, products } = acceptance
  const valid =
    products.length >= 1 &&
    products.length <= 5 &&
    products.every((product) => PRODUCT.test(product))
  return valid ? parseAcceptanceRef(ref) : null
}

/** 一份 result.json；local = 来自 _local 目录。 */
export type ResultFile = { json: unknown; local: boolean; dir: string }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

function productsOf(raw: unknown): string[] {
  return (Array.isArray(raw) ? raw : []).map((item: unknown) =>
    isRecord(item) ? `${text(item.repo)}=${text(item.sha)}` : ''
  )
}

function sameProducts(raw: unknown, products: readonly string[]): boolean {
  const found = productsOf(raw).sort()
  return (
    found.length === products.length &&
    [...products].sort().every((product, index) => found[index] === product)
  )
}

const count = (value: unknown): number => (typeof value === 'number' ? value : 0)

/** result.json 的引用（不计 cases/ 的上级目录）与产品提交是否和登记一致。 */
export function matchesRegistration(
  json: unknown,
  acceptance: Pick<AcceptanceRef, 'ref' | 'products'>
): json is Record<string, unknown> {
  return (
    isRecord(json) &&
    shortRef(text(json.acceptance_ref)) === acceptance.ref &&
    sameProducts(json.product_commits, acceptance.products)
  )
}

function toResult(file: ResultFile, acceptance: AcceptanceRef): AcceptanceResult | null {
  const { json } = file
  if (!matchesRegistration(json, acceptance)) {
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
    source: status === 'LOCAL_ADVISORY' ? 'local' : 'terminal',
    status,
    passed: count(counts.passed),
    failed: count(counts.failed),
    expected: count(counts.expected),
    reasons: [...reasonLines(json.blockers), ...reasonLines(json.fail_reasons)].slice(0, 5),
    runId: text(json.run_id),
    finishedAt: text(json.finished_at),
    // 文件实际所在处：证据整个搬过之后，结果里记的还是旧路径。
    evidenceDir: file.dir
  }
}

/** 引用与产品提交完全一致的结果里取最新；面板与终端的权威结果优先于本地自测。 */
export function matchResult(
  acceptance: AcceptanceRef,
  files: readonly ResultFile[],
  panel: readonly AcceptanceResult[] = []
): AcceptanceResult | undefined {
  const matched = [
    ...panel,
    ...files
      .map((file) => toResult(file, acceptance))
      .filter((result): result is AcceptanceResult => result !== null)
  ].sort((a, b) => (Date.parse(b.finishedAt) || 0) - (Date.parse(a.finishedAt) || 0))
  return matched.find((result) => result.source !== 'local') ?? matched[0]
}

/** 面板验收跑完的记录；停止与进行中不算结果。 */
export function panelResult(run: AcceptanceRun): AcceptanceResult | null {
  const status =
    run.state === 'passed'
      ? 'PASS'
      : run.state === 'failed'
        ? 'FAIL'
        : run.state === 'blocked'
          ? 'BLOCKED'
          : null
  return status
    ? {
        ref: run.ref,
        products: run.products,
        source: 'panel',
        status,
        passed: run.passed,
        failed: run.failed,
        expected: run.total,
        reasons: run.reasons,
        runId: run.runId,
        finishedAt: run.finishedAt ?? '',
        evidenceDir: run.evidenceDir
      }
    : null
}
