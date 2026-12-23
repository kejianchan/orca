// 「待发布」与发版：选项保持、下拉与推进的范围、「发版」按钮、用例通过提示。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task, TaskStatus } from './domain/task-model'
import { applyRelease } from './domain/task-release'
import { applyPatch, createTask, validateInput } from './domain/task-rules'
import type { AcceptanceRun, TaskProgress } from './protocol'
import * as panelModule from './panel'
import { acceptanceTick } from './panel-acceptance-state'

const at = '2026-12-01T00:00:00.000Z'
const ref = `qa@${'1'.repeat(40)}:cases/demo`
const products = [`orca=${'2'.repeat(40)}`]
const registered = { ref, products, by: 'Chen', at }

function sample(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    key: 'T-1',
    title: '订单导出',
    source: '',
    description: '',
    priority: 'medium',
    status: 'review',
    planDate: null,
    dueDate: null,
    labels: [],
    assignee: null,
    assignHistory: [],
    activity: [],
    createdAt: at,
    updatedAt: at,
    ...over
  }
}

const subtask: SubTask = {
  id: 's1',
  key: 'T-1.1',
  title: '子任务',
  description: '',
  status: 'review',
  stage: null,
  assignee: null,
  assignHistory: [],
  progress: null,
  acceptance: registered,
  dispatches: [],
  activity: [],
  createdAt: at,
  updatedAt: at
}

function panelRun(result: TaskProgress['acceptance'][string] | undefined): AcceptanceRun | null {
  return result?.source === 'panel'
    ? {
        runId: result.runId,
        ref,
        products,
        state: 'passed',
        cases: {},
        passed: result.passed,
        failed: 0,
        total: result.expected,
        reasons: [],
        startedAt: at,
        finishedAt: at,
        evidenceDir: ''
      }
    : null
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

async function open(
  initial: Task[],
  persisted: Record<string, unknown> = {},
  acceptance: TaskProgress['acceptance'] = {}
) {
  let tasks = initial
  const log: string[] = []
  const patch = (id: string, input: Parameters<typeof applyPatch>[1]): Task => {
    const applied = applyPatch(
      tasks.find((t) => t.id === id)!,
      input,
      new Date().toISOString()
    )
    if (!applied.ok) {
      throw new Error(applied.message)
    }
    tasks = tasks.map((t) => (t.id === id ? applied.task : t))
    return applied.task
  }
  const requests = {
    'tasks.list': () => ({ tasks }),
    'tasks.bots': () => ({ bots: [] }),
    'tasks.progress': () => ({ subtasks: {}, unclassified: [], fetchedAt: at, acceptance }),
    'tasks.create': (input: never) => {
      const checked = validateInput(input)
      if (!checked.ok) {
        throw new Error(checked.message)
      }
      const created = createTask(checked.value, { id: 'new', seq: 9, now: at })
      tasks = [...tasks, created]
      return created
    },
    'tasks.update': (input: { id: string; patch: Parameters<typeof applyPatch>[1] }) =>
      patch(input.id, input.patch),
    'tasks.setStatus': ({ id, status }: { id: string; status: TaskStatus }) => {
      log.push(`status:${status}`)
      return patch(id, { status })
    },
    'tasks.release': ({ id }: { id: string }) => {
      log.push(`release:${id}`)
      const applied = applyRelease(
        tasks.find((t) => t.id === id)!,
        new Date().toISOString()
      )
      if (!applied.ok) {
        throw Object.assign(new Error(applied.message), { code: 'invalid' })
      }
      tasks = tasks.map((t) => (t.id === id ? applied.task : t))
      return applied.task
    },
    'acceptance.cases': () => ({
      ref,
      products,
      projectId: 'p',
      projectRoot: '/Users/demo/work',
      cases: []
    }),
    // 提示看面板运行：面板来源的结果对应一次已结束的运行。
    'acceptance.status': () => ({
      run: panelRun(acceptance.t1),
      manualIds: [],
      manual: {},
      marksCorrupt: false
    })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the in-memory fake implements only the requests these tests use; the host mock type wants the full map.
  const host = mockHost({ requests: requests as never })
  panel = await mount(panelModule, {
    host,
    persisted: { plugin: { 'filter.status': 'all', ...persisted } }
  })
  return { view: panel, log, task: (id = 't1') => tasks.find((t) => t.id === id)! }
}

const statusValues = (view: TestPanel, label: string): string[] => {
  const options = view.find({ type: 'Select', label })!.props.options
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Select options are { value, label } objects built by the panel.
  return (options as { value: string }[]).map((option) => option.value)
}
const statusOf = (view: TestPanel): string[] => statusValues(view, '修改 T-1 的状态')

test('是否需要发版：默认不需要，选需要后保存、只改标题都保持', async () => {
  const { view, task } = await open([])
  await view.press({ text: '新建' })
  assert.equal(view.valueOf({ label: '是否需要发版' }), 'no')
  assert.equal(statusValues(view, '状态').includes('release'), false)
  await view.type({ label: '标题（必填）' }, '甲')
  await view.press({ text: '保存' })
  assert.equal(task('new').needsRelease === true, false)

  await view.choose({ label: '更多操作 T-9' }, 'edit')
  await view.select({ label: '是否需要发版' }, 'yes')
  assert.ok(statusValues(view, '状态').includes('release'))
  await view.press({ text: '保存' })
  assert.equal(task('new').needsRelease, true)

  await view.choose({ label: '更多操作 T-9' }, 'edit')
  assert.equal(view.valueOf({ label: '是否需要发版' }), 'yes')
  await view.type({ label: '标题（必填）' }, '乙', { replace: true })
  await view.press({ text: '保存' })
  assert.equal(task('new').title, '乙')
  assert.equal(task('new').needsRelease, true)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('旧草稿没有发版字段：能打开和保存，任务的选项保持原值', async () => {
  const draft = {
    id: 't1',
    title: '改过的标题',
    source: '',
    priority: 'medium',
    status: 'review',
    planDate: '',
    dueDate: '',
    description: '',
    error: ''
  }
  const { view, task } = await open([sample({ needsRelease: true })], { draft })
  assert.equal(view.valueOf({ label: '是否需要发版' }), 'yes')
  await view.press({ text: '保存' })
  assert.equal(task().title, '改过的标题')
  assert.equal(task().needsRelease, true)
  assert.deepEqual(view.errors, [])
})

test('需要发版：待验收推进到待发布，收起展开都有「发版」，登记后已完成', async () => {
  const { view, log, task } = await open([sample({ needsRelease: true, subtasks: [] })])
  assert.ok(statusOf(view).includes('release'))
  assert.equal(view.find({ text: '发版' }), null)
  await view.press({ label: '推进到 待发布' })
  assert.equal(task().status, 'release')
  assert.equal(view.find({ label: /^推进到/ }), null)
  assert.ok(view.find({ text: '等你发版，发完点右边登记' }))
  assert.ok(view.find({ type: 'Button', text: '发版' }))
  await view.press({ label: '展开 T-1' })
  assert.ok(view.find({ text: '需要' }))
  await view.press({ type: 'Button', text: '发版' })
  assert.deepEqual(log, ['status:release', 'release:t1'])
  assert.equal(task().status, 'done')
  assert.equal(view.find({ type: 'Button', text: '发版' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('不需要发版的任务与子任务没有「待发布」，推进仍到已完成', async () => {
  const { view } = await open([sample({ subtasks: [subtask] })])
  assert.equal(statusOf(view).includes('release'), false)
  assert.ok(view.find({ label: '推进到 已完成' }))
  await view.press({ label: '展开 T-1' })
  assert.equal(view.find({ text: '发版：' }), null)

  await panel?.unmount()
  const detail = await open([sample({ needsRelease: true, subtasks: [subtask] })], {
    detail: { taskId: 't1', subId: 's1' }
  })
  assert.equal(statusValues(detail.view, '修改 T-1.1 的状态').includes('release'), false)
  assert.ok(detail.view.find({ label: '推进到 已完成' }))
})

test('待发布改成不需要发版：状态与「发版」按钮都保留', async () => {
  const { view, task } = await open([sample({ needsRelease: true, status: 'release' })])
  await view.choose({ label: '更多操作 T-1' }, 'edit')
  await view.select({ label: '是否需要发版' }, 'no')
  assert.equal(view.valueOf({ label: '状态' }), 'release')
  assert.ok(statusValues(view, '状态').includes('release'))
  await view.press({ text: '保存' })
  assert.equal(task().status, 'release')
  assert.equal(task().needsRelease === true, false)
  assert.ok(statusOf(view).includes('release'))
  assert.ok(view.find({ type: 'Button', text: '发版' }))
})

test('待发布时不提示「可确认任务」', async () => {
  const done = { ...subtask, status: 'done' as const }
  const { view } = await open([sample({ needsRelease: true, status: 'release', subtasks: [done] })])
  assert.ok(view.find({ text: '1/1' }))
  assert.equal(view.find({ text: /可确认任务/ }), null)
})

const result = (over: Partial<TaskProgress['acceptance'][string]> = {}) => ({
  ref,
  products,
  source: 'panel' as const,
  status: 'PASS' as const,
  passed: 2,
  failed: 0,
  expected: 2,
  reasons: [],
  runId: 'r1',
  finishedAt: at,
  evidenceDir: '',
  ...over
})

for (const [name, over, needsRelease, hint] of [
  ['面板全过', {}, false, '验收用例已通过，可改为已完成'],
  ['面板全过且需要发版', {}, true, '验收用例已通过，可改为待发布'],
  ['终端手工执行', { source: 'terminal' as const }, false, null],
  ['有用例被跳过', { passed: 1 }, false, null]
] as const) {
  test(`用例通过提示：${name}`, async () => {
    const { view } = await open(
      [sample({ needsRelease, acceptance: registered })],
      { expanded: { t1: true } },
      { t1: result(over) }
    )
    await view.select({ type: 'Tabs' }, 'acceptance')
    await acceptanceTick(Date.now() + 60_000)
    await view.settled()
    assert.ok(view.find({ text: /✅ 通过/ }))
    if (hint) {
      assert.ok(view.find({ text: hint }))
    } else {
      assert.equal(view.find({ text: /可改为/ }), null)
    }
  })
}
