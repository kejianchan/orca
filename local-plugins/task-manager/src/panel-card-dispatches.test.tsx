// 卡片「派发」页：去重排序、子任务标签、打开会话。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'
const subtask = (id: string, seq: number): SubTask => ({
  id,
  key: `T-1.${seq}`,
  title: seq === 3 ? '标题超过十二个字的第三个子任务' : `子任务${seq}`,
  description: '',
  status: 'doing',
  stage: null,
  assignee: null,
  assignHistory: [],
  progress: null,
  dispatches: [],
  acceptance: null,
  activity: [],
  createdAt: at,
  updatedAt: at
})
const task = (subtasks: SubTask[]): Task => ({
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
  subtasks,
  createdAt: at,
  updatedAt: at
})
const dispatch = (dispatchId: string, title: string, minute = 0): DispatchView => ({
  dispatchId,
  title,
  state: 'running',
  reason: '',
  workspace: '',
  lastActivity: '',
  reportPath: '',
  startedAt: `2026-12-01T00:0${minute}:00.000Z`,
  endedAt: null,
  linked: false
})
const both = dispatch('ctx_1', '两边都有', 1)
const loose = dispatch('ctx_3', '没归类甲', 2)
const progressOf = (
  subtasks: TaskProgress['subtasks'],
  unclassified: DispatchView[]
): TaskProgress => ({ subtasks, unclassified, acceptance: {}, fetchedAt: at })

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

async function open(subtasks: SubTask[], readProgress: () => TaskProgress) {
  const calls: { name: string; input: unknown }[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task(subtasks)] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': readProgress,
      'dispatches.open': (input) => {
        calls.push({ name: 'dispatches.open', input })
        throw new Error('没能打开会话，请稍后重试')
      }
    }
  })
  panel = await mount(panelModule, { host })
  await panel.press({ label: '展开 T-1' })
  await panel.settled()
  return { view: panel, calls }
}

test('每条派发只列一次并按时间倒序，标签写子任务标题，点标签打开这条', async () => {
  const { view, calls } = await open([subtask('s1', 1), subtask('s2', 2), subtask('s3', 3)], () =>
    progressOf({ s1: [dispatch('ctx_2', '只在一', 3), both], s3: [both] }, [loose])
  )
  assert.ok(view.find({ text: '派发 3' }))
  await view.select({ type: 'Tabs', label: 'T-1 详情' }, 'dispatches')
  assert.deepEqual(
    view.findAll({ type: 'List' }).map((list) => list.props.label),
    ['派发 只在一', '派发 没归类甲', '派发 两边都有']
  )
  assert.equal(view.findAll({ type: 'Button', text: '子任务1' }).length, 2)
  assert.equal(view.find({ text: '子任务2' }), null)
  assert.equal(view.find({ label: '把「没归类甲」归到子任务' }), null)
  const long = view.findAll({ type: 'Button', text: '标题超过十二个字的第三个…' })
  assert.equal(long.length, 1)
  assert.equal(long[0].props.tooltip, '标题超过十二个字的第三个子任务')
  await view.press({ type: 'Button', text: '标题超过十二个字的第三个…' })
  await view.settled()
  assert.deepEqual(calls, [
    { name: 'dispatches.open', input: { dispatchId: 'ctx_1', title: '两边都有' } }
  ])
  assert.ok(view.find({ text: /没能打开会话/ }))
})

test('没有子任务时平铺可点，打不开时写原因', async () => {
  const { view, calls } = await open([], () => progressOf({}, [loose]))
  await view.select({ type: 'Tabs', label: 'T-1 详情' }, 'dispatches')
  assert.equal(view.find({ type: 'Button', text: /子任务/ }), null)
  await view.press({ type: 'ListItem', text: /没归类甲/ })
  await view.settled()
  assert.deepEqual(calls, [
    { name: 'dispatches.open', input: { dispatchId: 'ctx_3', title: '没归类甲' } }
  ])
  assert.ok(view.find({ text: /没能打开会话/ }))
})
