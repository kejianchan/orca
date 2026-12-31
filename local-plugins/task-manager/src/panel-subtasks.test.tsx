// 容易悄悄坏掉的部分：定时刷新（隐藏停止、不重叠、失败保留）与子任务 / 父任务指派互不串。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import type { AcceptanceManualMark, TaskProgress } from './protocol'
import * as panelModule from './panel'
import { sortSubtasks } from './panel-format'
import { POLL_MS, pollTick } from './panel-progress-state'

const at = '2026-12-01T00:00:00.000Z'
const sub: SubTask = {
  id: 's1',
  key: 'T-1.1',
  title: '子任务数据',
  description: '',
  status: 'doing',
  stage: 'test',
  assignee: 'Dora',
  assignHistory: [],
  progress: null,
  dispatches: [],
  acceptance: null,
  activity: [],
  createdAt: at,
  updatedAt: at
}
const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务追踪',
  source: '',
  description: '',
  priority: 'high',
  status: 'doing',
  planDate: null,
  dueDate: null,
  labels: [],
  assignee: 'Chen',
  assignHistory: [],
  activity: [],
  subtasks: [sub],
  createdAt: at,
  updatedAt: at
}

const progress: TaskProgress = {
  subtasks: {
    s1: [
      {
        dispatchId: 'ctx_1',
        title: '修复刷新问题',
        state: 'running',
        reason: '',
        workspace: 'feat-x',
        lastActivity: '3m ago',
        reportPath: '',
        startedAt: at,
        endedAt: null,
        linked: false
      }
    ]
  },
  unclassified: [],
  acceptance: {},
  fetchedAt: at
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

async function open(
  readProgress: () => TaskProgress | Promise<TaskProgress>,
  persisted: Record<string, unknown>
) {
  const calls: { name: string; input: unknown }[] = []
  const answer = <T,>(name: string, input: unknown, value: T): T => {
    calls.push({ name, input })
    return value
  }
  const host = mockHost({
    requests: {
      'tasks.list': () => answer('tasks.list', null, { tasks: [task] }),
      'tasks.bots': () => ({
        bots: [
          { name: 'Chen', agent: 'claude', specialty: '', paused: false },
          { name: 'Eve', agent: 'claude', specialty: '', paused: false }
        ]
      }),
      'tasks.progress': (input) => {
        calls.push({ name: 'tasks.progress', input })
        return readProgress()
      },
      'subtasks.assign': (input) => answer('subtasks.assign', input, task),
      'tasks.assign': (input) => answer('tasks.assign', input, task)
    }
  })
  panel = await mount(panelModule, { host, persisted: { plugin: persisted } })
  const count = (name: string): number => calls.filter((call) => call.name === name).length
  return { view: panel, calls, count }
}

const detail = { detail: { taskId: 't1', subId: 's1' } }
const later = (rounds: number): number => Date.now() + rounds * (POLL_MS + 1000)

test('面板隐藏时不发请求，重新可见后恢复', async () => {
  const { view, count } = await open(() => progress, detail)
  await view.setVisible(false)
  const before = [count('tasks.list'), count('tasks.progress')]
  await pollTick(later(1))
  await view.post('tasks.changed', { count: 1 })
  assert.deepEqual([count('tasks.list'), count('tasks.progress')], before)
  await view.setVisible(true)
  await pollTick()
  await view.settled()
  assert.deepEqual([count('tasks.list'), count('tasks.progress')], [before[0] + 1, before[1] + 1])
})

test('上一次进度还没回来时，定时刷新不再发起', async () => {
  let release: (value: TaskProgress) => void = () => undefined
  let slow = false
  const { view, count } = await open(
    () => (slow ? new Promise<TaskProgress>((resolve) => (release = resolve)) : progress),
    detail
  )
  slow = true
  const before = count('tasks.progress')
  const first = pollTick(later(1))
  await new Promise((resolve) => setTimeout(resolve, 20))
  const second = pollTick(later(2))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(count('tasks.progress'), before + 1)
  release(progress)
  await Promise.all([first, second])
  await view.settled()
})

test('进度读取失败时保留上次结果并提示', async () => {
  let broken = false
  const { view } = await open(() => {
    if (broken) {
      throw new Error('超时')
    }
    return progress
  }, detail)
  broken = true
  await pollTick(later(1))
  await view.settled()
  assert.ok(view.find({ text: /修复刷新问题/ }))
  assert.ok(view.find({ text: /暂时取不到最新进度（上次 \d\d:\d\d）/ }))
  assert.ok(view.find({ text: /feat-x · 3 分钟前有活动/ }))
})

test('子任务与父任务的待发选择互不串', async () => {
  const { view, calls } = await open(() => progress, detail)
  await view.select({ label: '重新指派 T-1.1' }, 'Eve')
  await view.press({ text: '‹ 返回 T-1' })
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
  assert.equal(view.find({ text: '派给' }), null)
  await view.press({ label: '展开 T-1' })
  await view.press({ type: 'ListItem', text: /T-1\.1/ })
  await view.press({ text: '派给' })
  assert.deepEqual(
    calls.filter((call) => call.name.endsWith('.assign')),
    [{ name: 'subtasks.assign', input: { taskId: 't1', subId: 's1', bot: 'Eve' } }]
  )
})

test('重新登记后进度读取失败时，旧提交的通过结果不出现', async () => {
  const ref = 'qa@1111111111111111111111111111111111111111:cases/demo'
  const products = ['orca=2222222222222222222222222222222222222222', 'web=3333']
  const register = (next: string[]): void => {
    sub.acceptance = { ref, products: next, by: 'Chen', at }
  }
  register(products)
  let broken = false
  const { view } = await open(() => {
    if (broken) {
      throw new Error('超时')
    }
    const result = {
      ref,
      // 顺序与登记不同但内容相同，仍算一致。
      products: [products[1], products[0]],
      status: 'PASS' as const,
      passed: 2,
      failed: 0,
      expected: 2,
      reasons: [],
      source: 'panel' as const,
      runId: 'r1',
      finishedAt: at,
      evidenceDir: ''
    }
    return { ...progress, acceptance: { s1: result } }
  }, detail)
  await view.select({ type: 'Tabs', label: '子任务内容' }, 'acceptance')
  assert.ok(view.find({ text: /通过 2\/2/ }))
  broken = true
  register(['orca=4444444444444444444444444444444444444444', 'web=3333'])
  await view.post('tasks.changed', { count: 1 })
  await view.settled()
  assert.ok(view.find({ text: /orca@4444444/ }))
  assert.equal(view.find({ text: /通过 2\/2|可改为已完成/ }), null)
  sub.acceptance = null
})

test('子任务不分状态、只按编号的数值排序，不改原数组', () => {
  const list = (
    [
      [10, 'todo'],
      [4, 'release'],
      [2, 'done'],
      [9, 'doing'],
      [5, 'review'],
      [1, 'cancelled'],
      [3, 'todo']
    ] as const
  ).map(([seq, status]) => ({ ...sub, key: `T-1.${seq}`, status }))
  const keys = sortSubtasks(list).map((item) => item.key.slice(4))
  assert.deepEqual(keys, ['1', '2', '3', '4', '5', '9', '10'])
  assert.deepEqual(
    list.map((item) => item.key.slice(4)),
    ['10', '4', '2', '9', '5', '1', '3']
  )
})

test('已结束的默认折叠；展开状态交给面板保存，重开后仍展开', async () => {
  sub.status = 'done'
  const card = { expanded: { t1: true } }
  const first = await open(() => progress, card)
  assert.equal(first.view.find({ type: 'ListItem', text: /T-1\.1/ }), null)
  await first.view.press({ text: '已完成 1 个 ▸' })
  assert.ok(first.view.find({ type: 'ListItem', text: /T-1\.1/ }))
  const saved = first.view.persisted.plugin
  await first.view.unmount()
  const second = await open(() => progress, { ...saved })
  assert.ok(second.view.find({ text: '已完成 1 个 ▾' }))
  assert.ok(second.view.find({ type: 'ListItem', text: /T-1\.1/ }))
  sub.status = 'doing'
})

test('展开的卡片为自己登记了用例的子任务读执行状态，点进详情时验收格已是对的', async () => {
  sub.status = 'review'
  sub.acceptance = {
    ref: 'qa@1111111111111111111111111111111111111111:cases/demo',
    products: ['orca=2222222222222222222222222222222222222222'],
    by: 'Chen',
    at
  }
  const read: (string | null)[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => progress,
      'acceptance.status': (input: { subId: string | null }) => {
        read.push(input.subId)
        const own = input.subId === 's1'
        const manual: Record<string, AcceptanceManualMark> = own
          ? { M01: { status: 'failed', reason: '', at } }
          : {}
        return { run: null, manualIds: ['M01'], manual, marksCorrupt: false }
      },
      'acceptance.cases': () => ({
        ref: 'qa@1111111111111111111111111111111111111111:cases/demo',
        products: ['orca=2222222222222222222222222222222222222222'],
        projectId: 'p',
        projectRoot: '',
        cases: []
      })
    }
  })
  panel = await mount(panelModule, { host, persisted: { plugin: { expanded: { t1: true } } } })
  await panel.settled()
  assert.ok(read.includes('s1'))
  assert.equal(panel.find({ type: 'Progress', label: /^T-1\.1 / }), null)
  await panel.press({ type: 'ListItem', text: /T-1\.1/ })
  const steps = panel.find({ type: 'Steps' })?.props.steps
  assert.ok(Array.isArray(steps))
  assert.equal(steps.find((step) => step.label === '验收')?.status, 'current')
  sub.status = 'doing'
  sub.acceptance = null
})
