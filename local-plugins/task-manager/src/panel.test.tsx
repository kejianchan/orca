// 面板交互：用内存里的假 worker（复用 domain 规则）作为 plugin.request 的桩。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { Task } from './domain/task-model'
import { applyPatch, createTask, formatLocalDate, validateInput } from './domain/task-rules'
import * as panelModule from './panel'

const DAY = 86_400_000
const day = (offset: number): string => formatLocalDate(new Date(Date.now() + offset * DAY))

function fakeWorker(initial: Task[] = []) {
  let tasks = [...initial]
  let seq = initial.length + 1
  const log: string[] = []
  const requests = {
    'tasks.list': () => ({ tasks }),
    'tasks.create': (input: never) => {
      log.push('create')
      const v = validateInput(input)
      if (!v.ok) {
        throw Object.assign(new Error(v.message), { code: 'invalid' })
      }
      const t = createTask(v.value, { id: `id${seq}`, seq: seq++, now: new Date().toISOString() })
      tasks = [...tasks, t]
      return t
    },
    'tasks.update': ({ id, patch }: { id: string; patch: never }) => {
      log.push('update')
      const cur = tasks.find((t) => t.id === id)!
      const r = applyPatch(cur, patch, new Date(Date.now() + 60_000).toISOString())
      if (!r.ok) {
        throw Object.assign(new Error(r.message), { code: 'invalid' })
      }
      tasks = tasks.map((t) => (t.id === id ? r.task : t))
      return r.task
    },
    'tasks.setStatus': ({ id, status }: { id: string; status: never }) => {
      log.push(`status:${status}`)
      const cur = tasks.find((t) => t.id === id)!
      const r = applyPatch(cur, { status }, new Date().toISOString())
      if (!r.ok) {
        throw new Error(r.message)
      }
      tasks = tasks.map((t) => (t.id === id ? r.task : t))
      return r.task
    },
    'tasks.delete': ({ id }: { id: string }) => {
      log.push('delete')
      tasks = tasks.filter((t) => t.id !== id)
      return { ok: true }
    }
  }
  return { requests, log, tasks: () => tasks }
}

function sample(over: Partial<Task> & Pick<Task, 'key' | 'title'>): Task {
  return {
    id: `id-${over.key}`,
    source: '',
    description: '',
    priority: 'medium',
    status: 'todo',
    planDate: null,
    dueDate: null,
    labels: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over
  }
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

async function open(tasks: Task[] = [], persisted?: Record<string, unknown>) {
  const fake = fakeWorker(tasks)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the in-memory fake implements only the requests this test uses; the host mock type wants the full map.
  const host = mockHost({ requests: fake.requests as never })
  panel = await mount(panelModule, {
    host,
    persisted: persisted ? { plugin: persisted } : undefined
  })
  return { fake, view: panel }
}

// 标题 / 提示放在组件 prop 里（EmptyState title、Callout title），按整棵树的文本判断。
const shown = (view: TestPanel, content: string): boolean =>
  JSON.stringify(view.tree()).includes(content)

test('S1 空状态显示引导文案', async () => {
  const { view } = await open()
  assert.ok(view.find({ text: '任务管理' }))
  assert.ok(shown(view, '还没有任务，点『新建』登记第一条'))
  assert.deepEqual(view.errors, [])
})

test('S2/S3/S4 新建：必填与日期校验就地提示，不发请求；成功后出现在列表', async () => {
  const { fake, view } = await open()
  await view.press({ text: '新建' })
  await view.press({ text: '保存' })
  assert.ok(view.find({ text: '请填写标题' }))
  assert.deepEqual(fake.log, [])

  await view.type({ label: '标题（必填）' }, '订单导出')
  await view.type({ label: '截止日期' }, '2026-13-40')
  await view.press({ text: '保存' })
  assert.ok(view.find({ text: /截止日期格式不对/ }))
  assert.deepEqual(fake.log, [])

  await view.type({ label: '截止日期' }, day(1), { replace: true })
  await view.type({ label: '计划日期' }, day(3))
  await view.press({ text: '保存' })
  assert.ok(view.find({ text: '计划日期不能晚于截止日期' }))

  await view.type({ label: '计划日期' }, '', { replace: true })
  await view.type({ label: '来源' }, '张三')
  await view.select({ label: '优先级' }, 'high')
  await view.press({ text: '保存' })
  assert.deepEqual(fake.log, ['create'])
  assert.ok(view.find({ text: '订单导出' }))
  assert.ok(view.find({ text: /来源 张三/ }))
  assert.equal(view.valueOf({ label: /修改 T-\d+ 的状态/ }), 'todo')
  assert.ok(view.find({ text: '高' }))
  assert.ok(view.find({ text: new RegExp(`截止 ${day(1)}`) }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('S5 编辑：表单预填，保存后列表更新，展开可见描述', async () => {
  const { view } = await open([sample({ key: 'T-1', title: '订单导出', source: '张三' })])
  await view.press({ label: '编辑 T-1' })
  assert.equal(view.valueOf({ label: '来源' }), '张三')
  await view.type({ label: '来源' }, '李四', { replace: true })
  await view.type({ label: '描述' }, '补充一段说明')
  await view.press({ text: '保存' })
  assert.ok(view.find({ text: /来源 李四/ }))
  await view.press({ label: '展开 T-1' })
  assert.ok(shown(view, '补充一段说明'))
})

test('S6 改状态：默认「未完成」下已完成的任务消失，切到「全部」可见', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })])
  await view.select({ label: '修改 T-1 的状态' }, 'doing')
  assert.equal(view.valueOf({ label: '修改 T-1 的状态' }), 'doing')
  await view.select({ label: '修改 T-1 的状态' }, 'done')
  assert.deepEqual(fake.log, ['status:doing', 'status:done'])
  assert.equal(view.find({ text: '订单导出' }), null)
  assert.ok(shown(view, '没有符合条件的任务'))
  await view.select({ label: '状态' }, 'all')
  assert.ok(view.find({ text: '订单导出' }))
})

test('S7 逾期标记与计数，完成后不再标逾期', async () => {
  const { view } = await open([
    sample({ key: 'T-1', title: '昨天到期', dueDate: day(-1) }),
    sample({ key: 'T-2', title: '今天到期的', dueDate: day(0) })
  ])
  assert.ok(view.find({ text: '逾期 1 天' }))
  assert.ok(view.find({ text: '今天到期' }))
  assert.ok(view.find({ text: '逾期 1' }))
  assert.ok(view.find({ text: '今天到期 1' }))
  await view.select({ label: '修改 T-1 的状态' }, 'done')
  assert.equal(view.find({ text: '逾期 1 天' }), null)
  assert.equal(view.find({ text: /^逾期 \d+$/ }), null)
})

test('S8 筛选：优先级、状态、关键字，计数正确', async () => {
  const { view } = await open([
    sample({ key: 'T-1', title: '甲', priority: 'high', status: 'doing', source: '张三' }),
    sample({ key: 'T-2', title: '乙', priority: 'medium', status: 'todo' }),
    sample({ key: 'T-3', title: '丙', priority: 'low', status: 'review' })
  ])
  assert.ok(view.find({ text: '共 3 条' }))
  await view.select({ label: '优先级' }, 'high')
  assert.ok(view.find({ text: '共 1 条' }))
  assert.ok(view.find({ text: '甲' }))
  assert.equal(view.find({ text: '乙' }), null)
  await view.select({ label: '优先级' }, 'all')
  await view.select({ label: '状态' }, 'doing')
  assert.ok(view.find({ text: '共 1 条' }))
  await view.select({ label: '状态' }, 'open')
  await view.type({ label: '搜索' }, '张三')
  assert.ok(view.find({ text: '共 1 条' }))
  assert.ok(view.find({ text: '甲' }))
  assert.deepEqual(view.errors, [])
})

test('S9 排序：截止日期升序，无截止日期最后', async () => {
  const { view } = await open([
    sample({ key: 'T-1', title: '三十号', dueDate: '2099-12-30' }),
    sample({ key: 'T-2', title: '二十五号', dueDate: '2099-12-25' }),
    sample({ key: 'T-3', title: '没日期' })
  ])
  const order = (): string[] =>
    view
      .findAll({ type: 'Text' })
      .map((b) => b.text ?? '')
      .filter((t) => ['三十号', '二十五号', '没日期'].includes(t))
  assert.deepEqual(order(), ['二十五号', '三十号', '没日期'])
})

test('S10 删除：第一次进入确认态不删，再按才删；过期后重新开始', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })])
  await view.press({ label: '删除 T-1' })
  assert.deepEqual(fake.log, [])
  assert.ok(view.find({ text: '确认删除' }))
  await view.press({ text: '确认删除' })
  assert.deepEqual(fake.log, ['delete'])
  assert.equal(view.find({ text: '订单导出' }), null)
})

test('S10 删除确认超过 3 秒失效：再按一次只是重新进入确认态', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })], {
    deleteArm: { id: 'id-T-1', at: Date.now() - 5000 }
  })
  assert.ok(view.find({ label: '删除 T-1' }))
  await view.press({ label: '删除 T-1' })
  assert.deepEqual(fake.log, [])
  assert.ok(view.find({ text: '确认删除' }))
})

test('筛选与排序选项记住（persist: plugin）', async () => {
  const { view } = await open([sample({ key: 'T-1', title: '甲' })])
  await view.select({ label: '状态' }, 'all')
  await view.select({ label: '排序' }, 'updated')
  await view.select({ label: '优先级' }, 'low')
  assert.equal(view.persisted.plugin['filter.status'], 'all')
  assert.equal(view.persisted.plugin['sort'], 'updated')
  assert.equal(view.persisted.plugin['filter.priority'], 'low')
})

test('worker 推送 tasks.changed 后面板刷新', async () => {
  const fake = fakeWorker([])
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the in-memory fake implements only the requests this test uses; the host mock type wants the full map.
  const host = mockHost({ requests: fake.requests as never })
  panel = await mount(panelModule, { host })
  assert.ok(shown(panel, '还没有任务，点『新建』登记第一条'))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake handler is invoked with a partial input on purpose.
  fake.requests['tasks.create']({ title: '别处新建的' } as never)
  await panel.post('tasks.changed', { count: 1 })
  assert.ok(panel.find({ text: '别处新建的' }))
})

test('数据文件损坏时显示错误与重试，不显示空状态', async () => {
  const host = mockHost({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stub only implements tasks.list; the host mock type wants the full map.
    requests: { 'tasks.list': () => ({ tasks: [], error: '任务数据文件已损坏' }) } as never
  })
  panel = await mount(panelModule, { host })
  assert.ok(shown(panel, '任务数据读取失败'))
  assert.ok(panel.find({ text: '重试' }))
  assert.ok(!shown(panel, '还没有任务，点『新建』登记第一条'))
})

test('推进按钮：待处理→进行中→待验收→已完成，已完成 / 已取消不显示', async () => {
  const { fake, view } = await open(
    [
      sample({ key: 'T-1', title: '甲' }),
      sample({ key: 'T-2', title: '乙', status: 'done' }),
      sample({ key: 'T-3', title: '丙', status: 'cancelled' })
    ],
    { 'filter.status': 'all' }
  )
  assert.ok(view.find({ label: '推进到 进行中' }))
  assert.equal(view.findAll({ label: /^推进到/ }).length, 1)
  await view.press({ label: '推进到 进行中' })
  assert.ok(view.find({ label: '推进到 待验收' }))
  await view.press({ label: '推进到 待验收' })
  assert.ok(view.find({ label: '推进到 已完成' }))
  await view.press({ label: '推进到 已完成' })
  assert.deepEqual(fake.log, ['status:doing', 'status:review', 'status:done'])
  assert.equal(view.findAll({ label: /^推进到/ }).length, 0)
  assert.deepEqual(view.errors, [])
})

test('状态下拉选项带彩色圆点，可改回任意状态', async () => {
  const { view } = await open([sample({ key: 'T-1', title: '甲', status: 'doing' })])
  assert.ok(shown(view, '🔵 进行中'))
  assert.ok(shown(view, '⚫ 已取消'))
  await view.select({ label: '修改 T-1 的状态' }, 'todo')
  assert.equal(view.valueOf({ label: '修改 T-1 的状态' }), 'todo')
})

test('卡片：标题行含优先级与逾期徽标，元信息行以编号开头', async () => {
  const { view } = await open([
    sample({ key: 'T-7', title: '甲', priority: 'high', dueDate: day(-2), source: '张三' })
  ])
  assert.ok(view.find({ text: '高' }))
  assert.ok(view.find({ text: '逾期 2 天' }))
  assert.ok(view.find({ text: /^T-7 · 来源 张三/ }))
})
