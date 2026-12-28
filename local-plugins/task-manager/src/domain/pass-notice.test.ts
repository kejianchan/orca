// 通知规则：一轮怎么算、发到哪个会话、下一步怎么写。
import { assert, test } from 'orca/testing'
import { AT, DEV, makeTask, passed } from '../integration/pass-notify-fixtures'
import { registrationOf } from '../storage/task-cli-gate.fixture'
import { linkTask } from './acceptance-link'
import { assignedChat, buildPassMessage } from './pass-notice'
import type { Task, TaskStatus } from './task-model'

test('轮次：原样再登记算新的一轮；没负责人的不补发；同一次登记发过的不再记', () => {
  const sub = (task: Task) => task.subtasks![0]
  const link = (task: Task, at: number): Task =>
    linkTask(task, new Map([['s1', { kind: 'passed', at }]]), 0, new Date(at).toISOString())
  const later = Date.parse(AT) + 60_000
  const first = link(makeTask({ acceptance: registrationOf() }), later)
  assert.equal(sub(first).activity.at(-1)?.notice?.state, 'pending')

  const done = sub(first).activity.at(-1)!
  const sent: Task = {
    ...first,
    subtasks: [
      {
        ...sub(first),
        status: 'review',
        activity: [{ ...done, notice: { ...done.notice!, state: 'sent' } }]
      }
    ]
  }
  assert.equal(sub(link(sent, later + 60_000)).activity.at(-1)?.notice, undefined)

  const again = { ...registrationOf(), at: '2026-12-23T00:00:00.000Z' }
  const renewed = { ...sent, subtasks: [{ ...sub(sent), acceptance: again }] }
  assert.equal(sub(link(renewed, later + 60_000)).activity.at(-1)?.notice?.state, 'pending')

  const nobody = passed({ ...makeTask(), assignee: null })
  assert.equal(sub(nobody).activity.at(-1)?.notice?.state, 'none')
})

test('会话只认最近一次指派的：打回修复、只有指派记录的通知会话不算，没有会话编号的为空', () => {
  const task = makeTask()
  const sub = task.subtasks![0]
  assert.equal(assignedChat(task, sub), 'chat-1')

  const later = '2026-12-21T00:00:00.000Z'
  const assign = { at: later, by: '主人', action: 'assign' as const, from: DEV, to: DEV, note: '' }
  const record = { bot: DEV, at: later, chatId: 'chat-other' }
  const sendBack = { registered: 'r', runId: null, caseIds: [] }
  const extra: Task = {
    ...task,
    assignHistory: [...task.assignHistory, record],
    activity: [...task.activity, { ...assign, sendBack }]
  }
  assert.equal(assignedChat(extra, sub), 'chat-1')
  const noticeOnly = { ...task, assignHistory: [...task.assignHistory, record] }
  assert.equal(assignedChat(noticeOnly, sub), 'chat-1')

  const own = { ...sub, assignee: DEV, assignHistory: [record], activity: [assign] }
  assert.equal(assignedChat(task, own), 'chat-other')
  assert.equal(assignedChat(task, { ...own, assignHistory: [], activity: [] }), null)
  const old = { ...task, assignHistory: [{ bot: DEV, at: AT }] }
  assert.equal(assignedChat(old, sub), null)
})

test('改派 X→Y→X 认最后一次给 X 的会话；跟随父任务的看父任务', () => {
  const steps = [
    ['X Bot', 'chat-x1'],
    ['Y Bot', 'chat-y'],
    ['X Bot', 'chat-x2']
  ].map(([bot, chatId], index) => {
    const at = `2026-12-2${index + 1}T00:00:00.000Z`
    const entry = { at, by: '主人', action: 'assign' as const, from: null, to: bot, note: '' }
    return { entry, record: { bot, at, chatId } }
  })
  const history = {
    assignee: 'X Bot',
    activity: steps.map((step) => step.entry),
    assignHistory: steps.map((step) => step.record)
  }
  const task = makeTask()
  const sub = task.subtasks![0]
  assert.equal(assignedChat(task, { ...sub, ...history }), 'chat-x2')
  assert.equal(assignedChat({ ...task, ...history }, sub), 'chat-x2')
})

test('下一步按父任务是否需要发版和当前状态写', () => {
  const step = (status: TaskStatus, needsRelease: boolean): string => {
    const task = { ...makeTask(), status, needsRelease }
    const { body } = buildPassMessage(task, task.subtasks![0], { cases: null, dispatches: [] })
    return body.split('\n').at(-1)!
  }
  const merge =
    '下一步：主人已在面板验收通过，请让原 worker 提交、合并、推送、同步 Gitee 并清理分支目录'
  for (const status of ['doing', 'done', 'cancelled'] as const) {
    assert.equal(step(status, false), merge)
  }
  assert.equal(step('release', true), '下一步：已进入待发布，只通知、不合并，等主人点发版')
  assert.equal(
    step('doing', true),
    '下一步：父任务需要发版，还没进入待发布；只通知、不合并，等主人点发版'
  )
  assert.equal(
    step('done', true),
    '下一步：父任务需要发版，目前是「已完成」；只通知、不合并，由主人决定'
  )
  assert.equal(
    step('cancelled', true),
    '下一步：父任务需要发版，目前是「已取消」；只通知、不合并，由主人决定'
  )
})

test('任务自己的原会话（任务打回、借用父任务用例时）', () => {
  assert.equal(assignedChat(makeTask(), null), 'chat-1')
})
