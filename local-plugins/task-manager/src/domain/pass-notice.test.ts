// 通知规则：一轮怎么算、发到哪个会话、下一步怎么写。
import { assert, test } from 'orca/testing'
import { AT, DEV, makeTask, passed } from '../integration/pass-notify-fixtures'
import { registrationOf } from '../storage/task-cli-gate.fixture'
import { linkTask } from './acceptance-link'
import { chatRoute, type ChatRoute } from './chat-route'
import type { Relation } from './dispatch-view'
import { buildPassMessage } from './pass-notice'
import type { SubTask, Task, TaskStatus } from './task-model'

/** 没有关联派发时第一个可试的会话，即当初指派的那个。 */
const assignedChat = (task: Task, sub: SubTask | null): string | null =>
  chatRoute(task, sub, []).candidates[0]?.chat ?? null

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
  // 子任务自己没有记录时退到父任务指派的会话。
  assert.equal(assignedChat(task, { ...own, assignHistory: [], activity: [] }), 'chat-1')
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

const relation = (
  dispatchId: string,
  recordedAt: number,
  parentOrcaSessionId: string
): Relation => ({
  dispatchId,
  recordedAt,
  parentOrcaSessionId,
  childWorkspaceId: '',
  followUpDispatchId: '',
  accepted: false,
  finalState: null
})
const chats = (route: ChatRoute): string[] => route.candidates.map((item) => item.chat)

test('会话顺序：派发会话按派出时间新到旧，再子任务、父任务的指派会话，同一个只试一次', () => {
  const task = makeTask()
  const at = '2026-12-21T00:00:00.000Z'
  const sub: SubTask = {
    ...task.subtasks![0],
    assignee: DEV,
    assignHistory: [{ bot: DEV, at, chatId: 'chat-own' }],
    activity: [{ at, by: '主人', action: 'assign', from: null, to: DEV, note: '' }],
    dispatches: ['d1', 'd2', 'd3']
  }
  const relations = [
    relation('d1', 1, 'chat-old'),
    relation('d3', 3, 'chat-own'),
    relation('d2', 2, 'chat-new')
  ]
  const route = chatRoute({ ...task, subtasks: [sub] }, sub, relations)
  assert.deepEqual(chats(route), ['chat-own', 'chat-new', 'chat-old', 'chat-1'])
  assert.deepEqual([route.missing, route.assigned], [null, true])
  // 任务自己没有派发这一步。
  assert.deepEqual(chats(chatRoute(task, null, relations)), ['chat-1'])
})

test('没有派出方会话时的原因：没有关联派发；关联了查不到、派发记录读不出来', () => {
  const task = makeTask()
  const sub = task.subtasks![0]
  assert.equal(chatRoute(task, sub, []).missing, '没有关联派发')
  assert.equal(chatRoute(task, sub, null).missing, '查不到派出它的会话')
  const linked = { ...sub, dispatches: ['d9'] }
  assert.equal(chatRoute(task, linked, []).missing, '查不到派出它的会话')
  assert.equal(chatRoute(task, linked, [relation('d9', 1, '')]).missing, '查不到派出它的会话')
  assert.equal(chatRoute(task, null, []).missing, null)
})
