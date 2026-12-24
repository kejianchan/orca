// 验收登记与结果判定：登记内容进进程参数与路径，必须挡住注入与路径穿越。
import { assert, test } from 'orca/testing'
import { checkAcceptance, matchResult, matchesRegistration } from './acceptance'
import { parseCases, parseScenarios } from './acceptance-cases'
import { parseTap } from './acceptance-report'
import { judgeRun, type RunFacts } from './acceptance-run'

const SHA = 'a'.repeat(40)
const good = {
  ref: `chen-qa@${SHA}:cases/orca-x`,
  products: [`orca=${SHA}`],
  by: 'A',
  at: ''
}

test('登记格式：夹带命令字符或路径穿越的一律不认', () => {
  assert.ok(checkAcceptance(good))
  for (const ref of [
    `${good.ref};rm -rf ~`,
    `${good.ref}\``,
    `${good.ref}\n`,
    `chen-qa@${SHA}:cases/..`,
    `chen-qa@${SHA}:cases/a_b`,
    `-x@${SHA}:cases/a`
  ]) {
    assert.equal(checkAcceptance({ ...good, ref }), null, ref)
  }
  assert.equal(checkAcceptance({ ...good, products: [`orca=${SHA}'`] }), null)
  assert.equal(checkAcceptance({ ...good, products: [] }), null)
})

test('结果匹配：提交不一致的不认，权威结果优先于更新的本地自测', () => {
  const file = (finished: string, local: boolean, sha = SHA) => ({
    local,
    dir: '/d',
    json: {
      acceptance_ref: good.ref,
      product_commits: [{ repo: 'orca', sha }],
      final_status: local ? 'LOCAL_ADVISORY' : 'PASS',
      finished_at: finished
    }
  })
  const files = [
    file('2026-01-01T00:00:00Z', false),
    file('2026-01-02T00:00:00Z', true),
    file('2026-01-03T00:00:00Z', false, 'b'.repeat(40))
  ]
  assert.equal(matchResult(good, files)?.status, 'PASS')
  assert.equal(matchResult(good, files.slice(1))?.status, 'LOCAL_ADVISORY')
})

test('进度解析：反转义测试名，跳过、缩进和没写完的行不算结果', () => {
  const tap = [
    'TAP version 13',
    'ok 1 - a \\# b \\\\ c',
    '    not ok 1 - nested',
    'not ok 2 - boom',
    '  ---',
    '  error: |-',
    '    line1',
    '    line2',
    '  ...',
    'ok 3 - later # SKIP',
    'ok 4 - half'
  ].join('\n')
  assert.deepEqual(parseTap(tap), [
    { name: 'a # b \\ c', passed: true, reason: '' },
    { name: 'boom', passed: false, reason: 'line1\nline2' }
  ])
})

test('判定：停止不显示通过；Runner 退出后以 result.json 覆盖进度标记；没跑到的记未执行', () => {
  const cases = parseCases(
    {
      suites: [
        {
          framework: 'command',
          tests: ['T1', 'T2'].map((id) => ({ id, match: `test#${id} x` }))
        }
      ]
    },
    ''
  )!
  const facts: RunFacts = {
    runId: 'r',
    ref: good.ref,
    products: good.products,
    startedAt: '',
    cases,
    stoppedAt: null,
    result: null,
    exit: null,
    alive: true,
    taps: ['not ok 1 - T1 x\n'],
    junits: [],
    output: '',
    endedAt: '',
    evidenceDir: ''
  }
  const result = { outcome: 'FAIL', suites: [{ tests: [{ id: 'T1', status: 'passed' }] }] }
  const statuses = (over: Partial<RunFacts>) => {
    const run = judgeRun({ ...facts, ...over })
    return [run.state, run.cases.T1.status, run.cases.T2.status]
  }
  assert.deepEqual(statuses({}), ['running', 'failed', 'pending'])
  assert.deepEqual(statuses({ alive: false }), ['blocked', 'failed', 'not_run'])
  // Runner 还没退出：写好的 result.json 不算数。
  assert.deepEqual(statuses({ result }), ['running', 'failed', 'pending'])
  assert.deepEqual(statuses({ result, exit: { code: 1 } }), ['failed', 'passed', 'not_run'])
  assert.deepEqual(statuses({ result: { outcome: 'PASS' }, stoppedAt: 't' }), [
    'stopped',
    'failed',
    'not_run'
  ])

  const passed = { ...result, outcome: 'PASS' }
  for (const code of [0, 3]) {
    assert.equal(statuses({ result: passed, exit: { code } })[0], 'passed')
  }
  // PASS 但退出码不对：不算通过，单条标记照常。
  const bad = judgeRun({ ...facts, result: passed, exit: { code: 1 }, output: 'tail line' })
  assert.deepEqual(
    [bad.state, bad.cases.T1.status, bad.reasons],
    ['blocked', 'passed', ['证据自检没过或脚本异常退出', 'tail line']]
  )
  // PASS 但没有退出码。
  assert.equal(statuses({ result: passed, alive: false })[0], 'blocked')
  assert.equal(statuses({ result: passed, exit: { code: null } })[0], 'blocked')
})

test('人工用例：自动在前人工在后；缺项、场景对不上、编号重复整份不对', () => {
  const markdown = [
    '| 场景 ID | 分类 | 前置条件 | 操作 | 期望结果 | 对应测试 ID |',
    '|---|---|---|---|---|---|',
    '| S1 | 界面 | 已装新包 | 看 | 清楚 | M01 |'
  ].join('\n')
  const auto = { framework: 'command', tests: [{ id: 'T1', match: 'test#T1 x' }] }
  const manual = { id: 'M01', scenario: 'S1', title: '清楚' }
  const parse = (value: unknown, suites: unknown[] = [auto]) =>
    parseCases({ suites, manual: value }, markdown)?.map((c) => [c.id, c.manual]) ?? null
  assert.deepEqual(parse([manual]), [
    ['T1', false],
    ['M01', true]
  ])
  assert.deepEqual(parse([manual], []), [['M01', true]])
  assert.deepEqual(parse(undefined), [['T1', false]])
  assert.equal(parse([], []), null)
  for (const bad of [
    {},
    [{ ...manual, id: '' }],
    [{ ...manual, title: ' ' }],
    [{ ...manual, scenario: 'S9' }],
    [{ id: 'M01', title: '清楚' }],
    [{ ...manual, id: 'T1' }],
    [manual, manual]
  ]) {
    assert.equal(parse(bad), null, JSON.stringify(bad))
  }
})

test('结果匹配：cases/ 前有没有上级目录算同一份，仓库、提交、用例名须一致', () => {
  const sha = '1'.repeat(40)
  const registration = { ref: `q@${sha}:cases/demo`, products: [] }
  const matches = (ref: string): boolean =>
    matchesRegistration({ acceptance_ref: ref, product_commits: [] }, registration)
  assert.ok(matches(`q@${sha}:cases/demo`))
  assert.ok(matches(`q@${sha}:qa/automation/cases/demo`))
  assert.ok(!matches(`r@${sha}:qa/cases/demo`))
  assert.ok(!matches(`q@${'2'.repeat(40)}:qa/cases/demo`))
  assert.ok(!matches(`q@${sha}:qa/cases/other`))
  assert.ok(!matches(`q@${sha}:qacases/demo`))
})

test('场景表：列名后带全角或半角括号说明也认，其他后缀不认', () => {
  const table = (precondition: string): string =>
    `| 场景 ID | 分类 | ${precondition} | 操作 | 期望结果 | 对应测试 ID |\n|---|---|---|---|---|---|\n| S1 | a | b | c | d | T1 |`
  for (const column of ['前置条件', '前置条件（数据 / 身份）', '前置条件 (data)']) {
    assert.equal(parseScenarios(table(column)).get('S1')?.precondition, 'b', column)
  }
  assert.equal(parseScenarios(table('前置条件补充')).size, 0)
})
