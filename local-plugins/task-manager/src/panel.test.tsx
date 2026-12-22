// 面板交互：用内存里的假 worker（复用 domain 规则）作为 plugin.request 的桩。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { Task, TaskStatus } from './domain/task-model'
import {
  applyAssign,
  applyPatch,
  createTask,
  formatLocalDate,
  validateInput
} from './domain/task-rules'
import * as panelModule from './panel'

const DAY = 86_400_000
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const day = (offset: number): string => formatLocalDate(new Date(Date.now() + offset * DAY))

function fakeWorker(initial: Task[] = []) {
  let tasks = [...initial]
  let seq = initial.length + 1
  const log: string[] = []
  const bots = [
    { name: 'Chen', agent: 'claude', specialty: '前端', paused: false },
    { name: 'Dora', agent: 'codex', specialty: '', paused: true }
  ]
  let botsMode: 'ok' | 'fail' | 'empty' | 'outdated' | 'update_required' = 'ok'
  let assignFails = false
  let assignMessage = '发送失败：Bot 没有响应'
  let botCalls = 0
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
    'tasks.setStatus': ({ id, status }: { id: string; status: TaskStatus }) => {
      log.push(`status:${status}`)
      const cur = tasks.find((t) => t.id === id)!
      const r = applyPatch(cur, { status }, new Date().toISOString())
      if (!r.ok) {
        throw new Error(r.message)
      }
      tasks = tasks.map((t) => (t.id === id ? r.task : t))
      return r.task
    },
    'tasks.bots': () => {
      botCalls++
      if (botsMode === 'outdated') {
        throw Object.assign(new Error('当前 Orca 版本不支持指派，请更新 Orca'), {
          code: 'orca_outdated'
        })
      }
      if (botsMode === 'update_required') {
        throw Object.assign(new Error('需要更新 Orca：当前版本不支持插件给 Bot 发消息'), {
          code: 'orca_update_required'
        })
      }
      if (botsMode === 'fail') {
        throw Object.assign(new Error('读取 Bot 列表失败，请确认 Orca 在运行'), {
          code: 'orca_unavailable'
        })
      }
      return { bots: botsMode === 'empty' ? [] : bots }
    },
    'tasks.assign': ({ id, bot }: { id: string; bot: string }) => {
      log.push(`assign:${id}:${bot}`)
      if (assignFails) {
        throw Object.assign(new Error(assignMessage), { code: 'send_failed' })
      }
      const cur = tasks.find((t) => t.id === id)!
      const next = applyAssign(cur, bot, new Date().toISOString())
      tasks = tasks.map((t) => (t.id === id ? next : t))
      return next
    },
    'tasks.delete': ({ id }: { id: string }) => {
      log.push('delete')
      tasks = tasks.filter((t) => t.id !== id)
      return { ok: true }
    }
  }
  return {
    requests,
    log,
    botCalls: () => botCalls,
    tasks: () => tasks,
    setBots: (mode: 'ok' | 'fail' | 'empty' | 'outdated' | 'update_required') => {
      botsMode = mode
    },
    failAssign: (on: boolean, message?: string) => {
      assignFails = on
      if (message) {
        assignMessage = message
      }
    }
  }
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
    assignee: null,
    assignHistory: [],
    activity: [],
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

async function mountWith(requests: object): Promise<TestPanel> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the in-memory fake implements only the requests these tests use; the host mock type wants the full map.
  const host = mockHost({ requests: requests as never })
  return mount(panelModule, { host })
}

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
  assert.ok(view.find({ text: /T-\d+ · 张三/ }))
  assert.equal(view.valueOf({ label: /修改 T-\d+ 的状态/ }), 'todo')
  assert.ok(view.find({ text: '高' }))
  assert.ok(view.find({ text: new RegExp(`截止 ${day(1)}`) }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
})

test('S5 编辑：表单预填，保存后列表更新，展开可见描述', async () => {
  const { view } = await open([sample({ key: 'T-1', title: '订单导出', source: '张三' })])
  await view.press({ label: '展开 T-1' })
  await view.press({ text: '编辑' })
  assert.equal(view.valueOf({ label: '来源' }), '张三')
  await view.type({ label: '来源' }, '李四', { replace: true })
  await view.type({ label: '描述' }, '补充一段说明')
  await view.press({ text: '保存' })
  assert.ok(view.find({ text: /T-1 · 李四/ }))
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

test('S10 删除：在展开详情里，第一次「删除」原地变「确认删除」，再按才删', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })])
  assert.equal(view.find({ text: '删除' }), null)
  await view.press({ label: '展开 T-1' })
  await view.press({ text: '删除' })
  assert.deepEqual(fake.log, [])
  assert.equal(view.find({ text: '删除' }), null)
  assert.ok(view.find({ text: '确认删除' }))
  await view.press({ text: '确认删除' })
  assert.deepEqual(fake.log, ['delete'])
  assert.equal(view.find({ text: '订单导出' }), null)
})

test('S10 删除确认 3 秒后恢复成「删除」，不会误删', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })])
  await view.press({ label: '展开 T-1' })
  await view.press({ text: '删除' })
  assert.ok(view.find({ text: '确认删除' }))
  await sleep(3200)
  await view.settled()
  assert.equal(view.find({ text: '确认删除' }), null)
  assert.ok(view.find({ text: '删除' }))
  assert.deepEqual(fake.log, [])
})

test('S10 删除确认已过期（重开面板）：再按一次只是重新进入确认态', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '订单导出' })], {
    deleteArm: { id: 'id-T-1', at: Date.now() - 5000 },
    expanded: { 'id-T-1': true }
  })
  assert.ok(view.find({ text: '删除' }))
  await view.press({ text: '删除' })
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
  assert.ok(view.find({ text: /^T-7 · 张三/ }))
  assert.equal(view.find({ text: /更新 / }), null)
})

const sendBtn = (view: TestPanel) => view.find({ text: '派给' })

test('指派 S1：预取缓存无 Skeleton；选 Chen → 改选 Dora（均不发送）→ 点「派给」才发送一次', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  assert.equal(fake.botCalls(), 1)
  assert.equal(view.findAll({ type: 'Skeleton' }).length, 0)
  assert.equal(view.find({ text: /^已指派/ }), null)
  assert.ok(shown(view, 'Dora（已暂停）'))
  assert.equal(sendBtn(view), null)
  await view.select({ label: '指派 T-1' }, 'Chen')
  assert.equal(view.valueOf({ label: '指派 T-1' }), 'Chen')
  assert.equal(sendBtn(view)?.props.tooltip, '派给 Chen')
  assert.ok(view.find({ label: '取消指派 T-1' }))
  // 待发时状态下拉与推进按钮让位
  assert.equal(view.find({ label: '修改 T-1 的状态' }), null)
  assert.equal(view.find({ label: /^推进到/ }), null)
  await view.select({ label: '指派 T-1' }, 'Dora')
  assert.equal(view.valueOf({ label: '指派 T-1' }), 'Dora')
  assert.equal(sendBtn(view)?.props.tooltip, '派给 Dora')
  assert.deepEqual(fake.log, [])
  await view.press({ text: '派给' })
  assert.deepEqual(fake.log, ['assign:id-T-1:Dora'])
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Dora')
  assert.equal(view.valueOf({ label: '修改 T-1 的状态' }), 'doing')
  assert.equal(sendBtn(view), null)
  // 折叠态不再单独占一行「已指派 X」
  assert.equal(view.find({ text: /^已指派/ }), null)
  assert.deepEqual(view.errors, [])
})

test('指派：点 × 恢复未选（状态控件回来），不发送', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  await view.select({ label: '指派 T-1' }, 'Chen')
  await view.press({ label: '取消指派 T-1' })
  assert.equal(sendBtn(view), null)
  assert.equal(view.valueOf({ label: '指派 T-1' }), '')
  assert.ok(view.find({ label: '修改 T-1 的状态' }))
  assert.deepEqual(fake.log, [])
})

test('指派：已指派任务选「重新发送给 X」→ 待发 → 派给；× 后恢复显示当前 Bot', async () => {
  const { fake, view } = await open([
    sample({
      key: 'T-1',
      title: '甲',
      status: 'doing',
      assignee: 'Chen',
      assignHistory: [{ bot: 'Chen', at: '2026-12-20T01:00:00.000Z' }]
    })
  ])
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
  assert.ok(shown(view, '重新发送给 Chen'))
  await view.select({ label: '重新指派 T-1' }, '__resend__')
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
  assert.equal(sendBtn(view)?.props.tooltip, '派给 Chen')
  await view.press({ label: '取消指派 T-1' })
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
  assert.equal(sendBtn(view), null)
  assert.deepEqual(fake.log, [])
  await view.select({ label: '重新指派 T-1' }, '__resend__')
  await view.press({ text: '派给' })
  assert.deepEqual(fake.log, ['assign:id-T-1:Chen'])
  await view.press({ label: '展开 T-1' })
  assert.ok(shown(view, '指派历史（2）'))
})

test('指派：成功后列表刷新被合并（不多次整体替换）', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  let lists = 0
  const orig = fake.requests['tasks.list']
  fake.requests['tasks.list'] = () => {
    lists++
    return orig()
  }
  await view.select({ label: '指派 T-1' }, 'Chen')
  await view.press({ text: '派给' })
  await view.post('tasks.changed', { count: 1 })
  assert.ok(lists >= 1 && lists <= 2, `list 调用 ${lists} 次`)
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
})

test('指派：选中后等 4 秒，待发选择仍在，不自动失效', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  await view.select({ label: '指派 T-1' }, 'Chen')
  await sleep(4000)
  await view.settled()
  assert.equal(view.valueOf({ label: '指派 T-1' }), 'Chen')
  assert.ok(sendBtn(view))
  assert.deepEqual(fake.log, [])
})

test('指派：同一时间只有一张卡片待发，选另一张会清掉前一张', async () => {
  const { fake, view } = await open([
    sample({ key: 'T-1', title: '甲' }),
    sample({ key: 'T-2', title: '乙' })
  ])
  await view.select({ label: '指派 T-1' }, 'Chen')
  assert.equal(view.findAll({ text: '派给' }).length, 1)
  await view.select({ label: '指派 T-2' }, 'Dora')
  assert.equal(view.valueOf({ label: '指派 T-1' }), '')
  assert.equal(view.valueOf({ label: '指派 T-2' }), 'Dora')
  assert.equal(view.findAll({ text: '派给' }).length, 1)
  assert.ok(view.find({ label: '修改 T-1 的状态' }))
  assert.deepEqual(fake.log, [])
})

test('指派：发送失败就地一行错误，任务不变，选择保留可直接重试', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  fake.failAssign(true)
  await view.select({ label: '指派 T-1' }, 'Chen')
  await view.press({ text: '派给' })
  assert.ok(view.find({ text: '指派失败：发送失败：Bot 没有响应' }))
  assert.equal(view.valueOf({ label: '指派 T-1' }), 'Chen')
  assert.ok(sendBtn(view))
  fake.failAssign(false)
  await view.press({ text: '派给' })
  assert.equal(view.find({ text: /^指派失败/ }), null)
  assert.equal(view.valueOf({ label: '重新指派 T-1' }), 'Chen')
  assert.equal(view.valueOf({ label: '修改 T-1 的状态' }), 'doing')
})

test('指派：Bot 列表获取失败 / 为空时下拉禁用并提示，可重试，不能发送', async () => {
  const fail = await open([sample({ key: 'T-1', title: '甲' })])
  await panel?.unmount()
  fail.fake.setBots('fail')
  panel = await mountWith(fail.fake.requests)
  assert.ok(shown(panel, '获取失败'))
  assert.equal(panel.find({ label: '指派 T-1' })?.disabled, true)
  assert.ok(shown(panel, '读取 Bot 列表失败'))
  fail.fake.setBots('empty')
  await panel.press({ label: '重试获取 Bot T-1' })
  assert.ok(shown(panel, '暂无 Bot'))
  assert.equal(panel.find({ label: '指派 T-1' })?.disabled, true)
  fail.fake.setBots('ok')
  await panel.press({ label: '重试获取 Bot T-1' })
  assert.equal(panel.find({ label: '指派 T-1' })?.disabled, false)
  assert.ok(!fail.fake.log.some((l) => l.startsWith('assign')))
})

test('指派：已指派任务遇到 Bot 列表失败，下拉仍显示当前 Bot（禁用）', async () => {
  const fake = fakeWorker([
    sample({ key: 'T-1', title: '甲', status: 'doing', assignee: 'Starting Bot' })
  ])
  fake.setBots('fail')
  panel = await mountWith(fake.requests)
  assert.equal(panel.find({ label: '重新指派 T-1' })?.props.value, 'Starting Bot')
  assert.equal(panel.find({ label: '重新指派 T-1' })?.disabled, true)
  assert.ok(panel.find({ label: '重试获取 Bot T-1' }))
})

test('指派：打开面板时缓存的 Bot 列表在后台刷新失败后仍保留', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  fake.setBots('fail')
  await view.post('tasks.changed', { count: 1 })
  assert.equal(view.find({ label: '指派 T-1' })?.disabled, false)
})

test('指派：待发选择与错误不持久化，重开面板不残留', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  fake.failAssign(true)
  await view.select({ label: '指派 T-1' }, 'Chen')
  assert.equal(view.persisted.plugin['assignPick'], undefined)
  await view.press({ text: '派给' })
  assert.equal(view.persisted.plugin['assignError'], undefined)
  await panel?.unmount()
  panel = await mountWith(fake.requests)
  assert.equal(panel.find({ text: '派给' }), null)
  assert.equal(panel.find({ text: /^指派失败/ }), null)
})

test('展开详情：显示指派时间、指派历史、Bot 回写记录，以及带文字的编辑 / 删除', async () => {
  const { view } = await open([
    sample({
      key: 'T-1',
      title: '甲',
      status: 'review',
      assignee: 'A',
      assignHistory: [{ bot: 'A', at: '2026-12-20T01:00:00.000Z' }],
      activity: [
        {
          at: '2026-12-20T01:00:00.000Z',
          by: '主人',
          action: 'assign',
          from: null,
          to: 'A',
          note: '状态由「待处理」自动转为「进行中」'
        },
        {
          at: '2026-12-20T02:00:00.000Z',
          by: 'A',
          action: 'status',
          from: 'todo',
          to: 'review',
          note: '已提交'
        }
      ]
    })
  ])
  assert.equal(view.find({ text: '编辑' }), null)
  assert.equal(view.find({ text: /更新 / }), null)
  await view.press({ label: '展开 T-1' })
  assert.ok(view.find({ text: /^已指派 A · / }))
  assert.ok(shown(view, '指派历史（1）'))
  assert.ok(shown(view, '操作记录'))
  assert.ok(shown(view, ' · A · 状态 待处理 → 待验收（已提交）'))
  assert.ok(shown(view, ' · 主人 · 指派 无 → A'))
  assert.ok(view.find({ text: '编辑' }))
  assert.ok(view.find({ text: '删除' }))
})

test('指派 S7：「指派给」筛选未指派 / 某 Bot，选项被记住', async () => {
  const { view } = await open([
    sample({ key: 'T-1', title: '甲', assignee: 'Chen' }),
    sample({ key: 'T-2', title: '乙', assignee: 'Dora' }),
    sample({ key: 'T-3', title: '丙' })
  ])
  await view.select({ label: '指派给' }, 'unassigned')
  assert.ok(view.find({ text: '共 1 条' }))
  assert.ok(view.find({ text: '丙' }))
  await view.select({ label: '指派给' }, 'bot:Chen')
  assert.ok(view.find({ text: '共 1 条' }))
  assert.ok(view.find({ text: '甲' }))
  assert.equal(view.persisted.plugin['filter.assignee'], 'bot:Chen')
  await view.select({ label: '指派给' }, 'all')
  assert.ok(view.find({ text: '共 3 条' }))
})

test('指派：重开面板后「指派给」筛选仍在', async () => {
  const { view } = await open(
    [sample({ key: 'T-1', title: '甲', assignee: 'Chen' }), sample({ key: 'T-3', title: '丙' })],
    { 'filter.assignee': 'bot:Chen' }
  )
  assert.ok(view.find({ text: '共 1 条' }))
  assert.equal(view.find({ text: '丙' }), null)
})

test('旧版 Orca：下拉禁用并显示「需更新 Orca」，无重试按钮，悬停提示给出完整说明，其他功能照常', async () => {
  const fake = fakeWorker([sample({ key: 'T-1', title: '甲' })])
  fake.setBots('outdated')
  panel = await mountWith(fake.requests)
  assert.ok(shown(panel, '需更新 Orca'))
  assert.equal(panel.find({ label: '指派 T-1' })?.disabled, true)
  assert.equal(panel.find({ label: /^重试获取 Bot/ }), null)
  assert.equal(
    panel.find({ label: '版本提示 T-1' })?.props.tooltip,
    '当前 Orca 版本不支持指派，请更新 Orca'
  )
  assert.ok(!shown(panel, '获取失败'))
  // 其他功能照常：改状态、新建
  await panel.select({ label: '修改 T-1 的状态' }, 'doing')
  assert.equal(panel.valueOf({ label: '修改 T-1 的状态' }), 'doing')
  await panel.press({ text: '新建' })
  await panel.type({ label: '标题（必填）' }, '新任务')
  await panel.press({ text: '保存' })
  assert.ok(panel.find({ text: '新任务' }))
  assert.deepEqual(panel.errors, [])
})

test('指派失败时卡片里原样显示 worker 返回的中文 message', async () => {
  const { fake, view } = await open([sample({ key: 'T-1', title: '甲' })])
  fake.failAssign(true, '发送失败：Bot 已暂停')
  await view.select({ label: '指派 T-1' }, 'Chen')
  await view.press({ text: '派给' })
  assert.ok(view.find({ text: '指派失败：发送失败：Bot 已暂停' }))
  assert.equal(view.valueOf({ label: '指派 T-1' }), 'Chen')
})

test('旧版 Orca（worker 实际使用的错误码 orca_update_required）同样置灰并提示', async () => {
  const fake = fakeWorker([sample({ key: 'T-1', title: '甲' })])
  fake.setBots('update_required')
  panel = await mountWith(fake.requests)
  assert.ok(shown(panel, '需更新 Orca'))
  assert.equal(panel.find({ label: '指派 T-1' })?.disabled, true)
  assert.equal(panel.find({ label: /^重试获取 Bot/ }), null)
  assert.equal(
    panel.find({ label: '版本提示 T-1' })?.props.tooltip,
    '需要更新 Orca：当前版本不支持插件给 Bot 发消息'
  )
})
