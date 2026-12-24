// 用例清单：解析锁定提交里的 manifest.json 与 acceptance.md。纯函数。
import type { AcceptanceCase, AcceptanceScenario } from './task-model'
import { isRecord } from '../type-guards'

/** reportName = JUnit 的 classname#name（或 playwright 标题）；tapName = progress.tap 里的测试名。 */
export type RunCase = Omit<AcceptanceCase, 'manual'> & { reportName: string; tapName: string }

/** 清单里的一条；人工用例没有 reportName / tapName。 */
export type ListedCase = RunCase & { manual: boolean }

const COLUMNS = ['场景 ID', '分类', '前置条件', '操作', '期望结果', '对应测试 ID']

/** 表头列名后面可以带一段括号说明，如「前置条件（数据 / 身份）」。 */
const isColumn = (cell: string, name: string): boolean =>
  cell.startsWith(name) && /^(?:\s*(?:（.*）|\(.*\)))?$/.test(cell.slice(name.length))

const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').trim())

export function parseScenarios(markdown: string): Map<string, AcceptanceScenario> {
  const scenarios = new Map<string, AcceptanceScenario>()
  let header: number[] | null = null
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) {
      header = null
      continue
    }
    const cells = cellsOf(line)
    if (!header) {
      const found = COLUMNS.map((name) => cells.findIndex((cell) => isColumn(cell, name)))
      header = found.every((index) => index >= 0) ? found : null
      continue
    }
    const [id, category, precondition, action, expected] = header.map((index) => cells[index] ?? '')
    if (id && !/^:?-+:?$/.test(id)) {
      scenarios.set(id, { id, category, precondition, action, expected })
    }
  }
  return scenarios
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

function namesOf(framework: unknown, test: Record<string, unknown>) {
  if (framework === 'command') {
    const match = text(test.match)
    const name = match.slice(match.indexOf('#') + 1)
    return { reportName: match, tapName: name, name }
  }
  if (framework === 'junit') {
    const method = text(test.method)
    return { reportName: `${text(test.class)}#${method}`, tapName: '', name: method }
  }
  const title = text(test.title)
  return { reportName: title, tapName: '', name: title }
}

function stripId(name: string, id: string): string {
  const rest = name.startsWith(id) ? name.slice(id.length) : null
  // 「T1」不能从「T10 …」里剥掉。
  return rest !== null && !/^[A-Za-z0-9_]/.test(rest) ? rest.replace(/^[\s:：.\-—]+/, '') : name
}

/** 可缺的顶层 manual；编号、标题、场景缺一条即整份不对。 */
function parseManual(
  value: unknown,
  scenarios: ReadonlyMap<string, AcceptanceScenario>
): ListedCase[] | null {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value)) {
    return null
  }
  const items: unknown[] = value
  const cases: ListedCase[] = []
  for (const item of items) {
    if (!isRecord(item)) {
      return null
    }
    const id = text(item.id)
    const title = text(item.title)
    const scenario = scenarios.get(text(item.scenario))
    if (!id || !title.trim() || !scenario) {
      return null
    }
    cases.push({ id, title, scenario, reportName: '', tapName: '', manual: true })
  }
  return cases
}

/** 自动用例在前、人工在后。清单格式不对返回 null；编号重复无法逐条记结果，也算不对。 */
export function parseCases(manifest: unknown, markdown: string): ListedCase[] | null {
  if (!isRecord(manifest) || !Array.isArray(manifest.suites)) {
    return null
  }
  const scenarios = parseScenarios(markdown)
  const cases: ListedCase[] = []
  const suites: unknown[] = manifest.suites
  for (const suite of suites) {
    if (!isRecord(suite) || !Array.isArray(suite.tests)) {
      return null
    }
    const tests: unknown[] = suite.tests
    for (const test of tests) {
      if (!isRecord(test) || !text(test.id)) {
        return null
      }
      const id = text(test.id)
      const { reportName, tapName, name } = namesOf(suite.framework, test)
      cases.push({
        id,
        title: stripId(name, id),
        scenario: scenarios.get(text(test.scenario)) ?? null,
        reportName,
        tapName,
        manual: false
      })
    }
  }
  const manual = parseManual(manifest.manual, scenarios)
  if (!manual) {
    return null
  }
  cases.push(...manual)
  return cases.length > 0 && new Set(cases.map((item) => item.id)).size === cases.length
    ? cases
    : null
}
