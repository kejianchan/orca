// 人工用例：标记、失败原因、计数与提示口径、旧登记、别的面板标记后的刷新。
import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceManualMark, AcceptanceRun } from './protocol'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'
const ref = `qa@${'1'.repeat(40)}:cases/demo`
const oldProducts = [`orca=${'2'.repeat(40)}`]
const newProducts = [`orca=${'3'.repeat(40)}`]

const auto = { id: 'T01', title: '自动用例', scenario: null, manual: false }
const m1 = { id: 'M01', title: '排版清楚', scenario: null, manual: true }
const m2 = { id: 'M02', title: '没有横向滚动条', scenario: null, manual: true }

const runOf = (state: AcceptanceRun['state']): AcceptanceRun => ({
  runId: 'r1',
  ref,
  products: oldProducts,
  state,
  cases: { T01: { status: state === 'passed' ? 'passed' : 'pending', reason: '' } },
  passed: state === 'passed' ? 1 : 0,
  failed: 0,
  total: 1,
  reasons: [],
  startedAt: at,
  finishedAt: state === 'running' ? null : at,
  evidenceDir: ''
})

const subtask = (status: SubTask['status']): SubTask => ({
  id: 's1',
  key: 'T-1.1',
  title: '子任务',
  description: '',
  status,
  stage: null,
  assignee: null,
  assignHistory: [],
  progress: null,
  acceptance: null,
  dispatches: [],
  activity: [],
  createdAt: at,
  updatedAt: at
})

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

type Options = {
  cases?: (typeof auto)[]
  run?: AcceptanceRun | null
  marks?: Record<string, AcceptanceManualMark>
  subtasks?: SubTask[]
  persisted?: Record<string, unknown>
  corrupt?: boolean
}

async function open(options: Options = {}) {
  const cases = options.cases ?? [auto, m1, m2]
  const marked: string[] = []
  const state = {
    products: oldProducts,
    run: options.run ?? null,
    marks: { ...options.marks },
    listed: cases,
    marked,
    statusReads: 0,
    failMark: ''
  }
  const task = (): Task => ({
    id: 't1',
    key: 'T-1',
    title: '任务',
    source: '',
    description: '',
    priority: 'medium',
    status: 'doing',
    planDate: null,
    dueDate: null,
    labels: [],
    assignee: null,
    assignHistory: [],
    activity: [],
    ...(options.subtasks ? { subtasks: options.subtasks } : {}),
    acceptance: { ref, products: state.products, by: 'Chen', at },
    createdAt: at,
    updatedAt: at
  })
  const status = () => ({
    run: state.run,
    manualIds: state.listed.filter((item) => item.manual).map((item) => item.id),
    manual: { ...state.marks },
    marksCorrupt: options.corrupt === true
  })
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task()] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'acceptance.cases': () => ({
        ref,
        products: state.products,
        projectId: 'p',
        projectRoot: '/Users/demo/work',
        cases: state.listed
      }),
      'acceptance.status': () => {
        state.statusReads += 1
        return status()
      },
      'acceptance.start': () => {
        state.run = runOf('running')
        return state.run
      },
      'acceptance.mark': (input: {
        products: string[]
        caseId: string
        status: 'passed' | 'failed'
        reason?: string
      }) => {
        state.marked.push(`${input.caseId}:${input.status}`)
        if (state.failMark) {
          throw hostError('cases_unavailable', state.failMark)
        }
        if (input.products[0] !== state.products[0]) {
          throw hostError('stale', '用例已重新登记，请刷新后重新看')
        }
        state.marks[input.caseId] = { status: input.status, reason: input.reason ?? '', at }
        return status()
      }
    }
  })
  panel = await mount(panelModule, { host, persisted: { plugin: options.persisted ?? {} } })
  return { view: panel, state }
}

const onCases = { acceptanceView: { taskId: 't1', subId: null } }
const onCard = { expanded: { t1: true } }
const passed: AcceptanceManualMark = { status: 'passed', reason: '', at }
const allMarked = { M01: passed, M02: passed }

const settle = async (view: TestPanel): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 20))
  await view.settled()
}
async function card(options: Options) {
  const opened = await open({ ...options, persisted: onCard })
  await opened.view.select({ type: 'Tabs' }, 'acceptance')
  await settle(opened.view)
  return opened
}
const hint = /可改为/

test('不跑脚本先标通过，显示主人与时间；开始验收后标记还在', async () => {
  const { view, state } = await open({ persisted: onCases })
  assert.ok(view.find({ text: '人工用例：通过 0 / 失败 0 / 未标 2' }))
  assert.equal(view.find({ type: 'Button', text: '通过' }), null)
  await view.press({ type: 'ListItem', text: /M01 排版清楚/ })
  await view.press({ type: 'Button', text: '通过' })
  assert.deepEqual(state.marked, ['M01:passed'])
  assert.ok(view.find({ text: /^主人 · 12-01/ }))
  assert.ok(view.find({ type: 'Button', text: '通过' }))
  assert.ok(view.find({ text: '人工用例：通过 1 / 失败 0 / 未标 1' }))
  await view.press({ type: 'Button', text: '开始验收' })
  assert.ok(view.find({ text: '人工用例：通过 1 / 失败 0 / 未标 1' }))
  assert.ok(view.find({ text: /^主人 · / }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('失败：取消不改原标记，确认后显示原因，可改标通过', async () => {
  const { view, state } = await open({ persisted: onCases, run: runOf('stopped') })
  assert.ok(view.find({ text: '待执行' }))
  await view.press({ type: 'ListItem', text: /M02 没有横向滚动条/ })
  await view.press({ type: 'Button', text: '失败' })
  await view.press({ type: 'Button', text: '取消' })
  assert.deepEqual(state.marked, [])
  await view.press({ type: 'Button', text: '失败' })
  await view.type({ label: 'M02 失败原因（选填）' }, '拖窄后出现滚动条')
  await view.press({ type: 'Button', text: '确认失败' })
  assert.ok(view.find({ text: '原因：拖窄后出现滚动条' }))
  assert.ok(view.find({ text: '人工用例：通过 0 / 失败 1 / 未标 1' }))
  await view.press({ type: 'Button', text: '通过' })
  assert.equal(view.find({ text: '原因：拖窄后出现滚动条' }), null)
  assert.ok(view.find({ text: '人工用例：通过 1 / 失败 0 / 未标 1' }))
  assert.deepEqual(view.refusals, [])
})

test('提示：人工没标完没有，标完出现；子任务没完成不出现', async () => {
  const first = await card({ run: runOf('passed'), marks: { M01: passed } })
  assert.ok(first.view.find({ text: '人工用例：通过 1 / 失败 0 / 未标 1' }))
  assert.equal(first.view.find({ text: hint }), null)
  first.state.marks.M02 = passed
  await first.view.post('tasks.changed', { count: 1 })
  await settle(first.view)
  assert.ok(first.view.find({ text: '验收用例已通过，可改为已完成' }))

  await panel?.unmount()
  const open_ = await card({
    run: runOf('passed'),
    marks: allMarked,
    subtasks: [subtask('doing')]
  })
  assert.equal(open_.view.find({ text: hint }), null)

  await panel?.unmount()
  const closed = await card({
    run: runOf('passed'),
    marks: allMarked,
    subtasks: [subtask('cancelled')]
  })
  assert.ok(closed.view.find({ text: hint }))
})

for (const state of ['running', 'stopped', 'blocked', 'failed'] as const) {
  test(`提示：最近一次面板运行是 ${state} 时没有`, async () => {
    const { view } = await card({ run: runOf(state), marks: allMarked })
    assert.equal(view.find({ text: hint }), null)
  })
}

test('展开卡片后不等轮询就有人工计数和提示，状态只读一次', async () => {
  const { view, state } = await open({ run: runOf('passed'), marks: allMarked })
  await settle(view)
  assert.equal(state.statusReads, 0)
  await view.press({ label: '展开 T-1' })
  await view.select({ type: 'Tabs' }, 'acceptance')
  await settle(view)
  assert.ok(view.find({ text: '人工用例：通过 2 / 失败 0 / 未标 0' }))
  assert.ok(view.find({ text: '验收用例已通过，可改为已完成' }))
  assert.equal(state.statusReads, 1)
  await view.press({ label: '收起 T-1' })
  await settle(view)
  assert.equal(state.statusReads, 1)
})

test('混合清单从没跑过脚本时没有提示', async () => {
  const { view } = await card({ run: null, marks: allMarked })
  assert.equal(view.find({ text: hint }), null)
})

test('只有人工用例：没有「开始验收」，逐条标完后出现提示', async () => {
  const { view } = await open({ cases: [m1, m2], persisted: onCases })
  assert.equal(view.find({ type: 'Button', text: '开始验收' }), null)
  await view.press({ type: 'ListItem', text: /M01/ })
  await view.press({ type: 'Button', text: '通过' })
  await view.press({ type: 'ListItem', text: /M01/ })
  await view.press({ type: 'ListItem', text: /M02/ })
  await view.press({ type: 'Button', text: '通过' })
  assert.ok(view.find({ text: '人工用例：通过 2 / 失败 0 / 未标 0' }))

  await panel?.unmount()
  const marked = await card({ cases: [m1, m2], marks: allMarked })
  assert.ok(marked.view.find({ text: '验收用例已通过，可改为已完成' }))
})

test('旧登记上标记：显示原因并换成新清单', async () => {
  const { view, state } = await open({ persisted: onCases })
  await view.press({ type: 'ListItem', text: /M01/ })
  state.products = newProducts
  state.listed = [auto, { ...m1, title: '新清单的用例' }]
  await view.press({ type: 'Button', text: '通过' })
  await settle(view)
  assert.ok(view.find({ text: '用例已重新登记，请刷新后重新看' }))
  assert.ok(view.find({ text: /新清单的用例/ }))
  assert.ok(view.find({ text: /orca@3333333/ }))
  assert.ok(view.find({ text: '人工用例：通过 0 / 失败 0 / 未标 1' }))
})

test('标记失败就地显示后台给的原因', async () => {
  const { view, state } = await open({ persisted: onCases })
  await view.press({ type: 'ListItem', text: /M01/ })
  state.failMark = '读不到用例清单'
  await view.press({ type: 'Button', text: '通过' })
  assert.ok(view.find({ text: '读不到用例清单' }))
  assert.ok(view.find({ text: '人工用例：通过 0 / 失败 0 / 未标 2' }))
})

test('子任务「用例」页借用父任务登记：只显示结果，没有标记按钮', async () => {
  const { view } = await open({
    subtasks: [subtask('doing')],
    marks: { M01: passed },
    persisted: {
      detail: { taskId: 't1', subId: 's1' },
      acceptanceOpenCases: { 't1:M01': true }
    }
  })
  await view.select({ type: 'Tabs', label: '子任务内容' }, 'acceptance')
  await settle(view)
  assert.ok(view.find({ text: '人工用例：通过 1 / 失败 0 / 未标 1' }))
  assert.equal(view.find({ type: 'Button', text: '通过' }), null)
  assert.equal(view.find({ text: hint }), null)
})

test('标记读不出来给提示；没有人工用例时不出现计数行', async () => {
  const corrupt = await open({ corrupt: true, persisted: onCases })
  assert.ok(corrupt.view.find({ text: '标记读不出来，请重新标记' }))

  await panel?.unmount()
  const plain = await open({ cases: [auto], persisted: onCases })
  assert.equal(plain.view.find({ text: /人工/ }), null)
})
