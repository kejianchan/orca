import { assert, test } from 'orca/testing'
import type { Task } from './task-model'
import {
  applyAssign,
  applyPatch,
  assigneeFilterOf,
  type AssigneeFilter,
  countDue,
  createTask,
  dueState,
  filterTasks,
  formatLocalDate,
  isValidDate,
  overdueDays,
  sortTasks,
  validateInput
} from './task-rules'
import { buildAssignMessage } from './assign-message'
import { addSubtask } from './subtask-rules'

function task(over: Partial<Task> = {}): Task {
  return {
    id: 'id',
    key: 'T-1',
    title: '任务',
    source: '',
    description: '',
    priority: 'medium',
    status: 'todo',
    planDate: null,
    dueDate: null,
    labels: [],
    assignee: null,
    assignHistory: [],
    activity: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over
  }
}

test('必填标题与长度限制', () => {
  assert.deepEqual(validateInput({ title: '   ' }), { ok: false, message: '请填写标题' })
  assert.equal(validateInput({ title: 'a'.repeat(201) }).ok, false)
  assert.equal(validateInput({ title: 'a'.repeat(200) }).ok, true)
  assert.equal(validateInput({ title: 'x', source: 's'.repeat(51) }).ok, false)
  assert.equal(validateInput({ title: 'x', description: 'd'.repeat(5001) }).ok, false)
})

test('默认优先级中、状态待处理，日期空串视为空', () => {
  const result = validateInput({ title: ' 订单导出 ', planDate: '', dueDate: '  ' })
  assert.ok(result.ok)
  if (result.ok) {
    assert.equal(result.value.title, '订单导出')
    assert.equal(result.value.priority, 'medium')
    assert.equal(result.value.status, 'todo')
    assert.equal(result.value.planDate, null)
    assert.equal(result.value.dueDate, null)
  }
})

test('日期必须是真实存在的 YYYY-MM-DD', () => {
  assert.equal(isValidDate('2026-12-25'), true)
  assert.equal(isValidDate('2026-13-40'), false)
  assert.equal(isValidDate('2026-02-30'), false)
  assert.equal(isValidDate('2024-02-29'), true)
  assert.equal(isValidDate('2026-1-5'), false)
  const bad = validateInput({ title: 'x', dueDate: '2026-13-40' })
  assert.equal(bad.ok, false)
  const plan = validateInput({ title: 'x', planDate: 'abc' })
  assert.equal(plan.ok, false)
})

test('计划日期晚于截止日期不通过，相等通过', () => {
  const bad = validateInput({ title: 'x', planDate: '2026-12-26', dueDate: '2026-12-25' })
  assert.deepEqual(bad, { ok: false, message: '计划日期不能晚于截止日期' })
  assert.equal(
    validateInput({ title: 'x', planDate: '2026-12-25', dueDate: '2026-12-25' }).ok,
    true
  )
})

test('非法优先级与状态被拒绝', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test deliberately passes a value outside the union to exercise validation.
  assert.equal(validateInput({ title: 'x', priority: 'urgent' as never }).ok, false)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test deliberately passes a value outside the union to exercise validation.
  assert.equal(validateInput({ title: 'x', status: 'wip' as never }).ok, false)
})

test('新建：key 用 nextSeq，创建与更新时间相同', () => {
  const v = validateInput({ title: 'x' })
  assert.ok(v.ok)
  if (v.ok) {
    const t = createTask(v.value, { id: 'a', seq: 12, now: '2026-12-22T06:30:00.000Z' })
    assert.equal(t.key, 'T-12')
    assert.equal(t.createdAt, t.updatedAt)
    assert.deepEqual(t.labels, [])
  }
})

test('更新刷新 updatedAt、不改 createdAt / key / id', () => {
  const base = task({ key: 'T-3', id: 'abc' })
  const r = applyPatch(base, { source: '李四', status: 'doing' }, '2026-12-22T10:00:00.000Z')
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.task.source, '李四')
    assert.equal(r.task.status, 'doing')
    assert.equal(r.task.updatedAt, '2026-12-22T10:00:00.000Z')
    assert.equal(r.task.createdAt, base.createdAt)
    assert.equal(r.task.key, 'T-3')
    assert.equal(r.task.id, 'abc')
  }
  const bad = applyPatch(base, { title: '' }, 'now')
  assert.equal(bad.ok, false)
})

test('逾期：截止日 < 今天且未关闭；今天到期；已完成 / 已取消不逾期', () => {
  const today = '2026-12-22'
  const overdue = task({ dueDate: '2026-12-20' })
  assert.equal(overdueDays(overdue, today), 2)
  assert.equal(dueState(overdue, today), 'overdue')
  assert.equal(overdueDays(task({ dueDate: '2026-12-21' }), today), 1)
  assert.equal(dueState(task({ dueDate: today }), today), 'today')
  assert.equal(overdueDays(task({ dueDate: today }), today), 0)
  assert.equal(dueState(task({ dueDate: '2026-12-23' }), today), null)
  assert.equal(dueState(task({ dueDate: null }), today), null)
  assert.equal(dueState(task({ dueDate: '2026-12-20', status: 'done' }), today), null)
  assert.equal(dueState(task({ dueDate: '2026-12-20', status: 'cancelled' }), today), null)
  assert.equal(dueState(task({ dueDate: today, status: 'done' }), today), null)
  assert.equal(overdueDays(task({ dueDate: '2025-12-31' }), '2026-01-01'), 1)
})

test('逾期与今天到期计数', () => {
  const tasks = [
    task({ dueDate: '2026-12-20' }),
    task({ dueDate: '2026-12-22' }),
    task({ dueDate: '2026-12-19', status: 'done' }),
    task({ dueDate: null })
  ]
  assert.deepEqual(countDue(tasks, '2026-12-22'), { overdue: 1, today: 1 })
})

test('筛选：默认「未完成」排除已完成 / 已取消，按优先级、状态、关键字', () => {
  const tasks = [
    task({ key: 'T-1', priority: 'high', status: 'doing', title: '订单导出', source: '张三' }),
    task({ key: 'T-2', priority: 'medium', status: 'todo', title: '报表合计', source: '李四' }),
    task({ key: 'T-3', priority: 'low', status: 'done', title: '旧事' }),
    task({ key: 'T-4', priority: 'low', status: 'cancelled', title: '取消的' }),
    task({ key: 'T-5', priority: 'low', status: 'review', title: 'Review Thing' })
  ]
  const keys = (list: Task[]): string[] => list.map((t) => t.key)
  const base = { status: 'open', priority: 'all', keyword: '' } as const
  assert.deepEqual(keys(filterTasks(tasks, base)), ['T-1', 'T-2', 'T-5'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, status: 'all' })), [
    'T-1',
    'T-2',
    'T-3',
    'T-4',
    'T-5'
  ])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, status: 'doing' })), ['T-1'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, status: 'done' })), ['T-3'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, priority: 'high' })), ['T-1'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, keyword: '张三' })), ['T-1'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, keyword: '订单' })), ['T-1'])
  assert.deepEqual(keys(filterTasks(tasks, { ...base, keyword: 'review' })), ['T-5'])
})

test('排序：截止日期升序、空日期最后；优先级；最近更新', () => {
  const a = task({
    key: 'T-1',
    dueDate: '2026-12-30',
    priority: 'low',
    updatedAt: '2026-12-03T00:00:00.000Z'
  })
  const b = task({
    key: 'T-2',
    dueDate: '2026-12-25',
    priority: 'medium',
    updatedAt: '2026-12-01T00:00:00.000Z'
  })
  const c = task({
    key: 'T-3',
    dueDate: null,
    priority: 'high',
    updatedAt: '2026-12-02T00:00:00.000Z'
  })
  const keys = (list: Task[]): string[] => list.map((t) => t.key)
  assert.deepEqual(keys(sortTasks([a, b, c], 'due')), ['T-2', 'T-1', 'T-3'])
  assert.deepEqual(keys(sortTasks([a, b, c], 'priority')), ['T-3', 'T-2', 'T-1'])
  assert.deepEqual(keys(sortTasks([a, b, c], 'updated')), ['T-1', 'T-3', 'T-2'])
  const input = [a, b, c]
  sortTasks(input, 'due')
  assert.deepEqual(keys(input), ['T-1', 'T-2', 'T-3'])
})

test('formatLocalDate 补零', () => {
  assert.equal(formatLocalDate(new Date(2026, 0, 5)), '2026-01-05')
})

test('筛选：按指派（全部 / 未指派 / 某个 Bot），默认全部', () => {
  const tasks = [
    task({ key: 'T-1', assignee: null }),
    task({ key: 'T-2', assignee: 'Chen' }),
    task({ key: 'T-3', assignee: 'Starting Bot' })
  ]
  const base = { status: 'all', priority: 'all', keyword: '' } as const
  const keys = (assignee?: AssigneeFilter): string[] =>
    filterTasks(tasks, { ...base, assignee }).map((t) => t.key)
  assert.deepEqual(keys(undefined), ['T-1', 'T-2', 'T-3'])
  assert.deepEqual(keys('all'), ['T-1', 'T-2', 'T-3'])
  assert.deepEqual(keys('unassigned'), ['T-1'])
  assert.deepEqual(keys(assigneeFilterOf('Chen')), ['T-2'])
  assert.deepEqual(keys(assigneeFilterOf('Starting Bot')), ['T-3'])
  assert.deepEqual(keys(assigneeFilterOf('不存在')), [])
})

test('applyPatch：状态变化记一条操作记录（默认操作人「主人」），其他修改不记', () => {
  const t = task({ status: 'todo' })
  const moved = applyPatch(t, { status: 'doing' }, '2026-12-22T01:00:00.000Z')
  assert.ok(moved.ok)
  if (moved.ok) {
    assert.deepEqual(moved.task.activity, [
      {
        at: '2026-12-22T01:00:00.000Z',
        by: '主人',
        action: 'status',
        from: 'todo',
        to: 'doing',
        note: ''
      }
    ])
  }
  const same = applyPatch(t, { title: '改名' }, '2026-12-22T01:00:00.000Z')
  assert.ok(same.ok)
  if (same.ok) {
    assert.deepEqual(same.task.activity, [])
  }
})

test('applyAssign：待处理转进行中，其他状态不动；历史与操作记录追加', () => {
  const now = '2026-12-22T02:00:00.000Z'
  const a = applyAssign(task({ status: 'todo' }), 'A', now)
  assert.equal(a.status, 'doing')
  assert.equal(a.assignee, 'A')
  assert.deepEqual(a.assignHistory, [{ bot: 'A', at: now }])
  assert.equal(a.activity.length, 1)
  assert.equal(a.activity[0].action, 'assign')
  assert.equal(a.activity[0].from, null)
  assert.equal(a.activity[0].to, 'A')
  assert.equal(a.updatedAt, now)
  const r = applyAssign(task({ status: 'review' }), 'A', now)
  assert.equal(r.status, 'review')
  const again = applyAssign(a, 'B', '2026-12-22T03:00:00.000Z')
  assert.equal(again.assignee, 'B')
  assert.equal(again.assignHistory.length, 2)
  assert.equal(again.activity[1].from, 'A')
  assert.equal(again.status, 'doing')
})

test('指派消息：登记方案与验收用例的命令不列别人的和已结束的子任务', () => {
  let parent = task({ key: 'T-1' })
  for (const id of ['mine', 'other', 'done']) {
    const added = addSubtask(parent, { title: id }, { id, now: '', by: '' })
    parent = added.ok ? added.task : parent
  }
  const [mine, other, done] = parent.subtasks ?? []
  const subtasks = [mine, { ...other, assignee: 'B' }, { ...done, status: 'done' as const }]
  const { body } = buildAssignMessage(
    { ...parent, subtasks },
    { bot: 'A', scriptPath: '/tmp/task.mjs' }
  )
  // 登记和提交确认各一条命令，都只写归收件人的那个。
  assert.deepEqual(body.match(/(?<= plan )\S+/g), ['T-1.1', 'T-1.1'])
  assert.ok(body.includes('plan T-1.1 --file <T-1.1 的方案文档> <原型图…>'))
  assert.ok(
    body.includes(
      [
        '- 登记方案（方案定稿或改动后）：只登记正式方案，也就是按项目规范写的 spec 和原型。给主人看的导读、确认清单、汇报和复核报告留在消息里，不要存成文件登记；没有 spec 的小改动，用 --text 写明改什么、规则和影响。',
        '  每个子任务只登记自己的那份（只写该子任务的改动和涉及文件，公共部分各放一份），不要把整份方案登记到多个子任务上。'
      ].join('\n')
    )
  )
  assert.ok(!body.includes('验收场景'), body)
  assert.deepEqual(body.match(/(?<= acceptance )\S+/g), ['T-1.1', 'T-1'])
})
