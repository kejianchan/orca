import { assert, test } from 'orca/testing'
import { linkTask } from './acceptance-link'
import { registrationChange } from './registration-change'
import { applyRelease, isReleased } from './task-release'
import type { ActivityEntry, SubTask, Task } from './task-model'

const ref = `qa@${'1'.repeat(40)}:cases/demo`
const products = [`orca=${'a'.repeat(40)}`]
const at = '2026-12-01T00:00:00.000Z'
const linked: ActivityEntry = {
  at,
  by: '主人',
  action: 'status',
  from: 'review',
  to: 'release',
  note: '',
  link: { kind: 'passed', registered: `${ref} ${products[0]}` }
}
const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务',
  source: '',
  description: '',
  priority: 'medium',
  status: 'release',
  planDate: null,
  dueDate: null,
  labels: [],
  assignee: null,
  assignHistory: [],
  activity: [linked],
  acceptance: { ref, products: [`orca=${'b'.repeat(40)}`], by: 'Chen', at },
  createdAt: at,
  updatedAt: at
}

test('旧的待发布任务登记发版时沿用联动当时的登记，换过的登记仍然提示', () => {
  const released = applyRelease(task, '2026-12-02T00:00:00.000Z')
  assert.ok(released.ok)
  assert.deepEqual(released.task.acceptedAs, { ref, products, at })
  assert.equal(registrationChange(released.task)?.kind, 'code')
})

test('旧数据里借父任务登记完成的子任务不当成「登记被删」', () => {
  const sub: SubTask = {
    ...task,
    key: 'T-1.1',
    status: 'done',
    stage: null,
    assignHistory: [],
    progress: null,
    dispatches: [],
    acceptance: null,
    activity: [{ ...linked, to: 'done' }]
  }
  assert.equal(registrationChange(sub), null)
})

test('重新验收通过的记录不算状态变更：发版认定不变，也不重复记', () => {
  const done: Task = {
    ...task,
    status: 'done',
    activity: [
      linked,
      { at, by: '主人', action: 'status', from: 'release', to: 'done', note: '已登记发版' }
    ],
    acceptedAs: { ref, products, at }
  }
  const verdicts = new Map([['t1', { kind: 'passed' as const, at: Date.parse(at) + 1000 }]])
  const next = linkTask(done, verdicts, 0, '2026-12-03T00:00:00.000Z')
  assert.equal(next.activity.at(-1)?.note, '重新验收通过')
  assert.equal(next.status, 'done')
  assert.ok(isReleased(next))
  assert.equal(linkTask(next, verdicts, 0, '2026-12-04T00:00:00.000Z'), next)
})
