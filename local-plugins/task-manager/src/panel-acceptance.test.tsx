// 面板验收里容易悄悄坏掉的部分：每秒刷新的起停与不重叠、重新登记、没通过时不能显示通过。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { Task } from './domain/task-model'
import type { AcceptanceRun, TaskProgress } from './protocol'
import * as panelModule from './panel'
import { acceptanceTick } from './panel-acceptance-state'

const at = '2026-12-01T00:00:00.000Z'
const ref = `qa@${'1'.repeat(40)}:cases/demo`
const products = [`orca=${'2'.repeat(40)}`]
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
  assignee: null,
  assignHistory: [],
  activity: [],
  createdAt: at,
  updatedAt: at
}

const runOf = (state: AcceptanceRun['state']): AcceptanceRun => ({
  runId: 'r2',
  ref,
  products,
  state,
  cases: { T01: { status: state === 'failed' ? 'failed' : 'pending', reason: '' } },
  passed: 0,
  failed: state === 'failed' ? 1 : 0,
  total: 1,
  reasons: [],
  startedAt: at,
  finishedAt: state === 'running' ? null : '2026-12-03T00:00:00.000Z',
  evidenceDir: ''
})

/** 进度里还是执行前的通过结果。 */
const progress: TaskProgress = {
  subtasks: {},
  unclassified: [],
  fetchedAt: at,
  acceptance: {
    t1: {
      ref,
      products,
      source: 'terminal',
      status: 'PASS',
      passed: 1,
      failed: 0,
      expected: 1,
      reasons: [],
      runId: 'r1',
      finishedAt: '2026-12-02T00:00:00.000Z',
      evidenceDir: ''
    }
  }
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

async function open(
  status: () => AcceptanceRun | Promise<AcceptanceRun>,
  persisted: Record<string, unknown>
) {
  task.acceptance = { ref, products, by: 'Chen', at }
  let reads = 0
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => progress,
      'acceptance.cases': () => ({
        ref,
        products: task.acceptance?.products ?? [],
        projectId: 'proj-1',
        projectRoot: '/Users/demo/work',
        cases: [{ id: 'T01', title: '唯一用例', scenario: null, manual: false }]
      }),
      'acceptance.status': async () => {
        reads += 1
        return { run: await status(), manualIds: [], manual: {}, marksCorrupt: false }
      }
    }
  })
  panel = await mount(panelModule, { host, persisted: { plugin: persisted } })
  return { view: panel, reads: () => reads }
}

const onCases = { acceptanceView: { taskId: 't1', subId: null } }
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

test('执行中的状态读取不重叠，面板隐藏或执行结束后停止', async () => {
  let release: ((run: AcceptanceRun) => void) | undefined
  let slow = false
  let state: AcceptanceRun['state'] = 'running'
  const { view, reads } = await open(
    () => (slow ? new Promise((resolve) => (release = resolve)) : runOf(state)),
    onCases
  )
  slow = true
  const before = reads()
  const first = acceptanceTick()
  await pause()
  const second = acceptanceTick()
  await pause()
  assert.equal(reads(), before + 1)
  slow = false
  release?.(runOf('running'))
  await Promise.all([first, second])

  await view.setVisible(false)
  const hiddenAt = reads()
  await acceptanceTick()
  assert.equal(reads(), hiddenAt)

  await view.setVisible(true)
  state = 'passed'
  await acceptanceTick()
  await view.settled()
  const finishedAt = reads()
  await acceptanceTick(Date.now() + 60_000)
  assert.equal(reads(), finishedAt)
})

test('重新登记后不显示旧的执行状态', async () => {
  const { view } = await open(() => runOf('failed'), onCases)
  assert.ok(view.find({ text: /❌ 未通过：0 通过/ }))
  task.acceptance = { ref, products: [`orca=${'3'.repeat(40)}`], by: 'Chen', at }
  await view.post('tasks.changed', { count: 1 })
  await acceptanceTick()
  await view.settled()
  assert.ok(view.find({ text: /orca@3333333/ }))
  assert.equal(view.find({ text: /未通过|❌/ }), null)
  assert.ok(view.find({ text: '开始验收' }))
})

test('之后的执行没通过或还在跑时，卡片不再显示此前的通过', async () => {
  let state: AcceptanceRun['state'] = 'failed'
  const { view } = await open(() => runOf(state), { expanded: { t1: true } })
  await view.select({ type: 'Tabs' }, 'acceptance')
  await acceptanceTick(Date.now() + 60_000)
  await view.settled()
  assert.ok(view.find({ text: /❌ 未通过 0\/1/ }))
  assert.equal(view.find({ text: /✅|可改为已完成/ }), null)
  state = 'running'
  await acceptanceTick(Date.now() + 120_000)
  await view.settled()
  assert.ok(view.find({ text: '正在验收…' }))
  assert.equal(view.find({ text: /✅|可改为已完成/ }), null)
})
