import { assert, mockHost, mount, test } from 'orca/testing'
import type { Task } from './domain/task-model'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'
const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务',
  source: '',
  description: '',
  priority: 'medium',
  status: 'cancelled',
  planDate: null,
  dueDate: null,
  labels: [],
  assignee: null,
  assignHistory: [],
  activity: [],
  createdAt: at,
  updatedAt: at
}
const session = {
  dispatchId: 'ctx_1',
  title: '导出接口',
  workspace: 'feat-a',
  startedAt: at,
  helpers: 2,
  alsoFor: []
}
const KEPT = '有 1 个子会话设为保持打开，还在跑，请打开会话处理'

test('停完还有保持打开的子会话：列表空了也提示，直到主人收起', async () => {
  let stopped = false
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'cancelled.sessions': () => ({ stop: 'ok', sessions: stopped ? [] : [session] }),
      'cancelled.stop': () => {
        stopped = true
        return { ok: true, helpersKeptOpen: 1 }
      }
    }
  })
  const view = await mount(panelModule, {
    host,
    persisted: { plugin: { cancelWatch: { t1: { taskId: 't1', subId: null } } } }
  })
  try {
    await view.settled()
    await view.press({ type: 'Button', text: '停止' })
    await view.press({ type: 'Button', text: '确认停止' })
    await view.settled()
    assert.ok(view.find({ text: KEPT }))
    assert.ok(!view.find({ text: '导出接口' }))
    await view.press({ type: 'Button', text: '收起' })
    assert.ok(!view.find({ text: KEPT }))
    assert.deepEqual(view.errors, [])
  } finally {
    await view.unmount()
  }
})
