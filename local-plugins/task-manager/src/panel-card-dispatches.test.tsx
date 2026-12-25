// 卡片「派发」页：计数去重、分组与未归类归类、打开会话。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import type { DispatchView, TaskProgress } from './protocol'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'
const subtask = (id: string, seq: number): SubTask => ({
  id,
  key: `T-1.${seq}`,
  title: `子任务${seq}`,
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
const dispatch = (dispatchId: string, title: string): DispatchView => ({
  dispatchId,
  title,
  state: 'running',
  reason: '',
  workspace: '',
  lastActivity: '',
  reportPath: '',
  startedAt: at,
  endedAt: null,
  linked: false
})
const both = dispatch('ctx_1', '两边都有')
const loose = dispatch('ctx_3', '没归类甲')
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
  let linked = false
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task(subtasks)] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => {
        const current = readProgress()
        return linked
          ? {
              ...current,
              subtasks: { ...current.subtasks, s2: [loose] },
              unclassified: current.unclassified.filter((item) => item !== loose)
            }
          : current
      },
      'subtasks.link': (input) => {
        calls.push({ name: 'subtasks.link', input })
        linked = true
        return task(subtasks)
      },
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

test('派发按子任务分组，重复关联只计一次，归类后移到对应分组', async () => {
  const { view, calls } = await open([subtask('s1', 1), subtask('s2', 2), subtask('s3', 3)], () =>
    progressOf({ s1: [both, dispatch('ctx_2', '只在一')], s3: [both] }, [
      loose,
      dispatch('ctx_4', '没归类乙')
    ])
  )
  assert.equal(view.find({ text: /未归类派发/ }), null)
  assert.ok(view.find({ text: '派发 4' }))
  await view.select({ type: 'Tabs', label: 'T-1 详情' }, 'dispatches')
  assert.ok(view.find({ text: 'T-1.1 子任务1' }))
  assert.ok(view.find({ text: 'T-1.3 子任务3' }))
  assert.equal(view.find({ text: 'T-1.2 子任务2' }), null)
  assert.ok(view.find({ text: '未归类派发（2）' }))
  await view.select({ label: '把「没归类甲」归到子任务' }, 's2')
  await view.settled()
  assert.deepEqual(calls, [
    { name: 'subtasks.link', input: { taskId: 't1', dispatchId: 'ctx_3', subId: 's2' } }
  ])
  assert.ok(view.find({ text: 'T-1.2 子任务2' }))
  assert.ok(view.find({ text: '未归类派发（1）' }))
  assert.ok(view.find({ text: '派发 4' }))
})

test('没有子任务时平铺可点，打不开时写原因', async () => {
  const { view, calls } = await open([], () => progressOf({}, [loose]))
  await view.select({ type: 'Tabs', label: 'T-1 详情' }, 'dispatches')
  assert.equal(view.find({ text: /未归类派发/ }), null)
  assert.equal(view.find({ label: '把「没归类甲」归到子任务' }), null)
  await view.press({ type: 'ListItem', text: /没归类甲/ })
  await view.settled()
  assert.deepEqual(calls, [
    { name: 'dispatches.open', input: { dispatchId: 'ctx_3', title: '没归类甲' } }
  ])
  assert.ok(view.find({ text: /没能打开会话/ }))
})
