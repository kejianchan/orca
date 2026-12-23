// 一次面板验收的判定：由停止标记、result.json、进程存活与进度文件得出。纯函数。
import type { RunCase } from './acceptance-cases'
import { parseJUnitFailures, parseTap } from './acceptance-report'
import type { AcceptanceCaseStatus, AcceptanceRun, AcceptanceRunState } from './task-model'
import { isRecord } from '../type-guards'

const MAX_CASE_REASON = 2000
const MAX_REASONS = 5
const MAX_REASON_LINE = 500

const OUTCOMES: Record<string, AcceptanceRunState> = {
  PASS: 'passed',
  FAIL: 'failed',
  BLOCKED: 'blocked'
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

export function reasonLines(list: unknown): string[] {
  return (Array.isArray(list) ? list : []).map((item: unknown) =>
    isRecord(item) ? `${text(item.code)}: ${text(item.detail)}` : text(item)
  )
}

export function outcomeState(result: Record<string, unknown>): AcceptanceRunState | null {
  const outcome = text(result.outcome)
  return Object.hasOwn(OUTCOMES, outcome) ? OUTCOMES[outcome] : null
}

/** 脚本没给出结果时，原因取输出末尾。 */
export function tailReasons(output: string): string[] {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-MAX_REASONS)
    .map((line) => line.slice(0, MAX_REASON_LINE))
  return lines.length > 0 ? lines : ['验收脚本异常退出，没有任何输出']
}

export type RunFacts = {
  runId: string
  ref: string
  products: string[]
  startedAt: string
  cases: readonly RunCase[]
  stoppedAt: string | null
  /** 与登记一致且带合法 outcome 的 result.json。 */
  result: Record<string, unknown> | null
  /** Runner 退出记录；code 为 null = 没有退出码。null = 还没记录。 */
  exit: { code: number | null } | null
  /** 只在没有退出记录时有意义。 */
  alive: boolean
  taps: readonly string[]
  junits: readonly string[]
  output: string
  /** 脚本结束时间（没有 result.json 时用）。 */
  endedAt: string
  evidenceDir: string
}

/** result.json 里逐条的状态；同一编号出现多次时失败优先。 */
function resultStatuses(result: Record<string, unknown>): Map<string, AcceptanceCaseStatus> {
  const statuses = new Map<string, AcceptanceCaseStatus>()
  const suites: unknown[] = Array.isArray(result.suites) ? result.suites : []
  for (const suite of suites) {
    const tests: unknown[] = isRecord(suite) && Array.isArray(suite.tests) ? suite.tests : []
    for (const test of tests) {
      if (isRecord(test) && statuses.get(text(test.id)) !== 'failed') {
        const status = test.status === 'passed' || test.status === 'failed' ? test.status : null
        statuses.set(text(test.id), status ?? 'not_run')
      }
    }
  }
  return statuses
}

// 0 = 权威通过，3 = 本地判定通过。
const PASS_EXIT_CODES = [0, 3]
const BAD_EXIT_REASON = '证据自检没过或脚本异常退出'

export function judgeRun(facts: RunFacts): AcceptanceRun {
  const { stoppedAt, result, exit, alive } = facts
  const running = !stoppedAt && !exit && alive
  const code = exit?.code ?? null
  const outcome = result && code !== null ? outcomeState(result) : null
  // 证据自检在 result.json 之后：没过时只有退出码能看出来。
  const badExit = outcome === 'passed' && code !== null && !PASS_EXIT_CODES.includes(code)
  const state: AcceptanceRunState = stoppedAt
    ? 'stopped'
    : running
      ? 'running'
      : badExit
        ? 'blocked'
        : (outcome ?? 'blocked')
  const final = !stoppedAt && !running && result ? resultStatuses(result) : null
  const progress = facts.taps.flatMap(parseTap)
  const failures = facts.junits.flatMap(parseJUnitFailures)

  const cases: AcceptanceRun['cases'] = {}
  for (const item of facts.cases) {
    const seen = item.tapName ? progress.filter((test) => test.name === item.tapName) : []
    const marked: AcceptanceCaseStatus | null = seen.some((test) => !test.passed)
      ? 'failed'
      : seen.length > 0
        ? 'passed'
        : null
    const status: AcceptanceCaseStatus = final
      ? (final.get(item.id) ?? 'not_run')
      : (marked ?? (state === 'running' ? 'pending' : 'not_run'))
    const failure = failures.find(
      ({ key, name }) =>
        key === item.reportName || (item.reportName !== '' && name.endsWith(item.reportName))
    )
    const reason =
      status === 'failed' ? failure?.reason || seen.find((test) => !test.passed)?.reason || '' : ''
    cases[item.id] = { status, reason: reason.slice(0, MAX_CASE_REASON) }
  }

  const count = (status: AcceptanceCaseStatus): number =>
    Object.values(cases).filter((item) => item.status === status).length
  let reasons: string[] = []
  if (badExit && !stoppedAt) {
    reasons = [BAD_EXIT_REASON, ...tailReasons(facts.output).slice(1 - MAX_REASONS)]
  } else if (result && outcome && !stoppedAt && state !== 'passed') {
    reasons = [...reasonLines(result.blockers), ...reasonLines(result.fail_reasons)]
  } else if (state === 'blocked') {
    reasons = tailReasons(facts.output)
  }
  return {
    runId: facts.runId,
    ref: facts.ref,
    products: facts.products,
    state,
    cases,
    passed: count('passed'),
    failed: count('failed'),
    total: facts.cases.length,
    reasons: reasons.slice(0, MAX_REASONS),
    startedAt: facts.startedAt,
    finishedAt:
      state === 'running' ? null : (stoppedAt ?? (text(result?.finished_at) || facts.endedAt)),
    evidenceDir: facts.evidenceDir
  }
}
