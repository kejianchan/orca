// 方案确认面板里容易悄悄错掉的部分：意见按子任务分开保存、清单没读到不能确认、长文接着看。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'

const subtask = (id: string, key: string): SubTask => ({
  id,
  key,
  title: `子任务 ${key}`,
  description: '',
  status: 'doing',
  stage: 'plan',
  assignee: 'Chen',
  assignHistory: [],
  progress: null,
  dispatches: [],
  acceptance: null,
  activity: [],
  plan: { path: '/work/a.txt', by: 'Chen', at },
  planReview: { state: 'submitted', submitted: { at, by: 'Chen', note: '' } },
  createdAt: at,
  updatedAt: at
})

const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务',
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
  subtasks: [subtask('s1', 'T-1.1'), subtask('s2', 'T-1.2')],
  createdAt: at,
  updatedAt: at
}

const file = { id: 'legacy', kind: 'text' as const, path: '/work/a.txt', by: 'Chen', at }
const list = (openable = true) => ({
  plan: { version: 'v', path: file.path, by: 'Chen', at, files: [{ ...file, openable }] }
})
const base = {
  'tasks.list': () => ({ tasks: [task], planReviewSince: at }),
  'tasks.bots': () => ({ bots: [] }),
  'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at })
}
const persisted = { plugin: { detail: { taskId: 't1', subId: 's1' } } }

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

test('清单读失败时不能确认和打回', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'subtasks.plan': () => {
        throw new Error('读不到')
      }
    }
  })
  const view = await mount(panelModule, { host, persisted })
  panel = view
  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  for (const text of ['确认方案', '打回']) {
    assert.equal(view.find({ type: 'Button', text })?.props.disabled, true, text)
  }
})

test('打回意见按子任务分开保存：切页、别的子任务、列表刷新都不丢也不串', async () => {
  const host = mockHost({ requests: { ...base, 'subtasks.plan': () => list() } })
  const view = await mount(panelModule, { host, persisted })
  panel = view
  const open = async (key: string): Promise<void> => {
    await view.press({ type: 'Button', text: '‹ 返回 T-1' })
    if (view.find({ label: '展开 T-1' })) {
      await view.press({ label: '展开 T-1' })
    }
    await view.press(view.findAll({ type: 'ListItem' }).find((el) => el.text.includes(key))!)
    await view.select({ type: 'Tabs' }, 'plan')
    await view.settled()
  }
  const draft = (): unknown => view.valueOf(view.find({ type: 'Textarea' })!)

  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  await view.press({ type: 'Button', text: '打回' })
  await view.type({ type: 'Textarea' }, '第一条意见', { replace: true })
  await view.select({ type: 'Tabs' }, 'prototype')
  await view.post('tasks.changed', { count: 1 })
  await view.settled()
  assert.equal(draft(), '第一条意见')

  await open('T-1.2')
  await view.press({ type: 'Button', text: '打回' })
  assert.equal(draft(), '')
  await open('T-1.1')
  assert.equal(draft(), '第一条意见')

  await view.type({ type: 'Textarea' }, '改'.repeat(2001), { replace: true })
  assert.equal(view.find({ type: 'Button', text: '发给 Chen' })?.props.disabled, true)
  assert.ok(view.find({ text: '意见最多 2000 字，现在 2001 字，请删减后再发' }))
})

test('长文逐段接着显示，失败可重试；面板快放不下时不再给「继续显示」', async () => {
  const part = 'a'.repeat(60_000)
  const asked: (number | undefined)[] = []
  let broken = true
  const host = mockHost({
    requests: {
      ...base,
      'subtasks.plan': () => list(),
      'subtasks.planFile': ({ part: index }: { part?: number }) => {
        asked.push(index)
        if (index === 1 && broken) {
          broken = false
          throw new Error('这一段读不到')
        }
        return { kind: 'text' as const, content: part, hasMore: true }
      }
    }
  })
  const view = await mount(panelModule, { host, persisted })
  panel = view
  await view.select({ type: 'Tabs' }, 'plan')
  await view.press({ type: 'Button', text: '查看' })
  const shown = (): number => view.findAll({ type: 'CodeView' }).length
  const more = { type: 'Button', text: '继续显示' } as const

  await view.press(more)
  await view.settled()
  assert.equal(shown(), 1)
  assert.ok(view.find({ text: '这一段读不到' }))
  await view.press({ type: 'Button', text: '重试' })
  await view.settled()
  assert.equal(shown(), 2)

  // 切走再回来，接上的段还在。
  await view.select({ type: 'Tabs' }, 'progress')
  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  assert.equal(shown(), 2)

  while (view.find(more)) {
    await view.press(more)
    await view.settled()
  }
  assert.equal(shown(), 7)
  assert.ok(view.find({ text: '已显示前 420000 字，面板放不下更多了，完整内容请点「打开」' }))
  assert.deepEqual(asked.slice(0, 3), [undefined, 1, 1])
  assert.deepEqual(view.errors, [])
})

test('看过之后登记换了或重新提交，先提示、再点一次才展开确认框；第一次提交不算改动', async () => {
  // 请求应答里不能带值为 undefined 的字段。
  const { planReview: _, ...unsubmitted } = subtask('s1', 'T-1.1')
  let current: SubTask = unsubmitted
  let fileAt = at
  const host = mockHost({
    requests: {
      ...base,
      'tasks.list': () => ({ tasks: [{ ...task, subtasks: [current] }], planReviewSince: at }),
      'subtasks.plan': () => ({
        plan: {
          ...list().plan,
          version: JSON.stringify([fileAt, current.planReview?.submitted.at]),
          at: fileAt,
          files: [{ ...file, at: fileAt, openable: true }]
        }
      })
    }
  })
  const view = await mount(panelModule, { host, persisted })
  panel = view
  const change = async (submittedAt: string): Promise<void> => {
    current = {
      ...current,
      plan: { path: file.path, by: 'Chen', at: fileAt },
      planReview: { state: 'submitted', submitted: { at: submittedAt, by: 'Chen', note: '' } }
    }
    await view.post('tasks.changed', { count: 1 })
    await view.select({ type: 'Tabs' }, 'prototype')
    await view.select({ type: 'Tabs' }, 'plan')
    await view.settled()
  }
  const confirm = { type: 'Button', text: '确认方案' } as const
  const boxed = (): boolean => Boolean(view.find({ type: 'Button', text: '确认，可以进开发' }))
  const told = (): boolean => Boolean(view.find({ text: '方案刚有改动，请刷新后再看' }))
  const cancel = () => view.press({ type: 'Button', text: '取消' })

  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  await change(at)
  await view.press(confirm)
  assert.deepEqual([boxed(), told()], [true, false], '第一次提交')
  await cancel()

  for (const [what, submittedAt, registeredAt] of [
    ['重新登记', at, '2026-12-02T00:00:00.000Z'],
    ['重新提交', '2026-12-03T00:00:00.000Z', '2026-12-02T00:00:00.000Z']
  ]) {
    fileAt = registeredAt
    await change(submittedAt)
    await view.press(confirm)
    assert.deepEqual([boxed(), told()], [false, true], what)
    await view.press(confirm)
    assert.deepEqual([boxed(), told()], [true, false], what)
    await cancel()
  }

  // 离开子任务再进来重新算起。
  fileAt = '2026-12-04T00:00:00.000Z'
  await view.press({ type: 'Button', text: '‹ 返回 T-1' })
  if (view.find({ label: '展开 T-1' })) {
    await view.press({ label: '展开 T-1' })
  }
  await view.press(view.findAll({ type: 'ListItem' }).find((el) => el.text.includes('T-1.1'))!)
  await change('2026-12-03T00:00:00.000Z')
  await view.press(confirm)
  assert.deepEqual([boxed(), told()], [true, false], '重新进来')
})

test('父任务已关闭时不显示确认栏', async () => {
  const host = mockHost({
    requests: {
      ...base,
      'tasks.list': () => ({ tasks: [{ ...task, status: 'cancelled' }], planReviewSince: at }),
      'subtasks.plan': () => list()
    }
  })
  const view = await mount(panelModule, { host, persisted })
  panel = view
  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  assert.equal(view.find({ type: 'Button', text: '确认方案' }), null)
})
