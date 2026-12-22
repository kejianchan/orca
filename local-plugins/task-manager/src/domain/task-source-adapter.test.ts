import { assert, test } from 'orca/testing'
import type { Task } from './task-model'
import { toTaskSourceItem } from './task-source-adapter'

const base: Task = {
  id: 't_1',
  key: 'T-12',
  title: '订单导出支持 Excel',
  source: '张三',
  description: '**多行**',
  priority: 'high',
  status: 'review',
  planDate: '2026-12-18',
  dueDate: '2026-12-25',
  labels: ['a'],
  assignee: 'Chen',
  assignHistory: [{ bot: 'Chen', at: '2026-12-22T06:40:00.000Z' }],
  activity: [],
  createdAt: '2026-12-22T06:30:00.000Z',
  updatedAt: '2026-12-22T07:00:00.000Z'
}

test('按 spec 第 7 节映射各字段', () => {
  const item = toTaskSourceItem(base)
  assert.equal(item.id, 't_1')
  assert.equal(item.identifier, 'T-12')
  assert.equal(item.key, 'T-12')
  assert.equal(item.title, '订单导出支持 Excel')
  assert.equal(item.description, '**多行**')
  assert.deepEqual(item.state, { id: 'review', name: '待验收', type: 'started' })
  assert.equal(item.status, '待验收')
  assert.equal(item.priority, 2)
  assert.equal(item.priorityName, 'High')
  assert.deepEqual(item.reporter, { displayName: '张三' })
  assert.deepEqual(item.assignee, { displayName: 'Chen' })
  assert.equal(item.dueDate, '2026-12-25')
  assert.deepEqual(item.labels, ['a'])
  assert.equal(item.createdAt, base.createdAt)
  assert.equal(item.updatedAt, base.updatedAt)
  assert.equal(item.url, null)
  assert.deepEqual(item.metadata, { startDate: '2026-12-18' })
})

test('状态分类与优先级数值覆盖全部取值', () => {
  const type = (status: Task['status']): string => toTaskSourceItem({ ...base, status }).state.type
  assert.equal(type('todo'), 'unstarted')
  assert.equal(type('doing'), 'started')
  assert.equal(type('review'), 'started')
  assert.equal(type('done'), 'completed')
  assert.equal(type('cancelled'), 'canceled')
  const prio = (priority: Task['priority']): number =>
    toTaskSourceItem({ ...base, priority }).priority
  assert.equal(prio('medium'), 3)
  assert.equal(prio('low'), 4)
})

test('无来源时 reporter 为 null，labels 是副本', () => {
  const item = toTaskSourceItem({ ...base, source: '' })
  assert.equal(item.reporter, null)
  item.labels.push('z')
  assert.deepEqual(base.labels, ['a'])
})

test('未指派时 assignee 为 null', () => {
  assert.equal(toTaskSourceItem({ ...base, assignee: null }).assignee, null)
})
