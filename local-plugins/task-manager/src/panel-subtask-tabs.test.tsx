// 子任务「方案」「原型」「用例」页里容易悄悄错掉的部分：旧请求盖新内容、登记变更作废、父任务回退。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { SubTask, Task } from './domain/task-model'
import type { SubPlanFileContent } from './protocol'
import * as panelModule from './panel'
import { acceptanceTick } from './panel-acceptance-state'
import { planImageView, planTick } from './panel-plan-state'

const at = '2026-12-01T00:00:00.000Z'
const ref = `qa@${'1'.repeat(40)}:cases/demo`
const sub: SubTask = {
  id: 's1',
  key: 'T-1.1',
  title: '子任务',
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
}
const other: SubTask = { ...sub, id: 's2', key: 'T-1.2' }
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
  subtasks: [sub, other],
  createdAt: at,
  updatedAt: at
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
  sub.plan = null
  task.acceptance = null
})

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))
const detail = { detail: { taskId: 't1', subId: 's1' } }

test('登记更新后换成新内容，晚回来的旧请求不盖掉它', async () => {
  const register = (time: string): void => {
    sub.plan = { path: '', by: 'Chen', at: time }
  }
  register(at)
  const pending: ((content: string) => void)[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'subtasks.plan': () => {
        const { by, at: time } = sub.plan!
        const file = { id: 'legacy', kind: 'text' as const, path: '', by, at: time }
        return { plan: { path: '', by, at: time, files: [{ ...file, openable: false }] } }
      },
      'subtasks.planFile': () =>
        new Promise<SubPlanFileContent>((resolve) =>
          pending.push((content) => resolve({ kind: 'text', content, truncated: false }))
        )
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  assert.equal(pending.length, 0)
  await view.select({ type: 'Tabs' }, 'plan')
  // 请求挂着时面板不算稳定，不能 await press。
  const selected = view.press({ type: 'Button', text: '查看' })
  await pause()
  register('2026-12-02T00:00:00.000Z')
  const posted = view.post('tasks.changed', { count: 1 })
  await pause()
  const ticked = planTick()
  await pause()
  assert.equal(pending.length, 2)
  pending[1]('新方案')
  await pause()
  pending[0]('旧方案')
  await Promise.all([selected, posted, ticked])
  await view.settled()
  assert.equal(view.find({ type: 'Markdown' })?.props.content, '新方案')
})

test('默认全部收起，展开的才读正文，读过的失败不自动重读；收起和展开在登记变化后保持', async () => {
  const entry = (id: string, name: string) => ({
    id,
    kind: 'text' as const,
    path: `/work/${name}`,
    by: 'Chen',
    at
  })
  const files = [entry('a', 'a.md'), entry('b', 'b.txt')]
  const register = (): void => {
    sub.plan = { path: '/work/a.md', by: 'Chen', at, files: [...files] }
  }
  register()
  const asked: string[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'subtasks.plan': () => ({
        plan: { ...sub.plan!, files: files.map((file) => ({ ...file, openable: true })) }
      }),
      'subtasks.planFile': ({ fileId }: { fileId: string }) => {
        asked.push(fileId)
        if (fileId === 'b') {
          throw new Error('存档读不到')
        }
        return { kind: 'text' as const, content: `正文 ${fileId}`, truncated: false }
      }
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  await view.select({ type: 'Tabs' }, 'plan')
  await planTick()
  await view.settled()
  assert.deepEqual(asked, [])
  await view.press(view.findAll({ type: 'Button', text: '查看' })[0])
  await view.press(view.findAll({ type: 'Button', text: '查看' })[0])
  await planTick()
  await view.settled()
  assert.deepEqual(asked, ['a', 'b'])
  assert.ok(view.find({ text: '存档读不到' }))
  assert.equal(view.find({ type: 'Markdown' })?.props.content, '正文 a')

  await view.press({ type: 'Button', text: '收起' })
  files.push(entry('c', 'c.md'))
  register()
  await view.post('tasks.changed', { count: 1 })
  await planTick()
  await view.settled()
  assert.ok(view.find({ text: '方案（3 个文件）' }))
  assert.equal(view.find({ type: 'Markdown' }), null)
  assert.ok(view.find({ text: '存档读不到' }))
  assert.deepEqual(asked, ['a', 'b'])
})

test('正文截断时，只有能打开的项提示点「打开」', async () => {
  for (const [openable, notice] of [
    [true, '内容过长，只显示前 60000 字，完整内容请点「打开」'],
    [false, '内容过长，只显示前 60000 字']
  ] as const) {
    sub.plan = { path: '/work/run.sh', by: 'Chen', at }
    const file = { id: 'legacy', kind: 'text' as const, path: '/work/run.sh', by: 'Chen', at }
    const host = mockHost({
      requests: {
        'tasks.list': () => ({ tasks: [task] }),
        'tasks.bots': () => ({ bots: [] }),
        'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
        'subtasks.plan': () => ({ plan: { ...sub.plan!, files: [{ ...file, openable }] } }),
        'subtasks.planFile': () => ({ kind: 'text' as const, content: '长', truncated: true })
      }
    })
    const view = await mount(panelModule, { host, persisted: { plugin: detail } })
    panel = view
    await view.select({ type: 'Tabs' }, 'plan')
    await view.press({ type: 'Button', text: '查看' })
    assert.ok(view.find({ text: notice }))
    await view.unmount()
    panel = undefined
  }
})

test('原型页逐张读图，换了登记先留着旧图；方案页不列也不读图片', async () => {
  const image = (id: string, time = at) => ({
    id,
    kind: 'image' as const,
    path: `/work/${id}.png`,
    by: 'Chen',
    at: time
  })
  const files = [image('a'), image('b'), image('c')]
  const register = (): void => {
    sub.plan = { path: files[0].path, by: 'Chen', at, files: [...files] }
  }
  register()
  const asked: string[] = []
  const pending: (() => void)[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'subtasks.plan': () => ({
        plan: { ...sub.plan!, files: files.map((file) => ({ ...file, openable: true })) }
      }),
      'subtasks.planFile': ({ fileId }: { fileId: string }) => {
        asked.push(fileId)
        const src = `${fileId}-${asked.length}.png`
        return new Promise<SubPlanFileContent>((resolve) =>
          pending.push(() => resolve({ kind: 'image', src }))
        )
      }
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  const sources = (): unknown[] => view.findAll({ type: 'Image' }).map((el) => el.props.src)

  await view.select({ type: 'Tabs' }, 'plan')
  await view.settled()
  assert.ok(view.find({ text: '还没有登记方案' }))
  assert.deepEqual(asked, [])

  const selected = view.select({ type: 'Tabs' }, 'prototype')
  await pause()
  // 上一张没回来前不读下一张，定时检查也不插队。
  const ticked = planTick()
  await pause()
  assert.deepEqual(asked, ['a'])
  for (let i = 0; i < 3; i += 1) {
    pending[i]()
    await pause()
  }
  await Promise.all([selected, ticked])
  await view.settled()
  assert.deepEqual(asked, ['a', 'b', 'c'])
  assert.deepEqual(sources(), ['a-1.png', 'b-2.png', 'c-3.png'])

  files[1] = image('b', '2026-12-02T00:00:00.000Z')
  register()
  const posted = view.post('tasks.changed', { count: 1 })
  await pause()
  const updated = planTick()
  await pause()
  assert.deepEqual(asked, ['a', 'b', 'c', 'b'])
  assert.deepEqual(sources(), ['a-1.png', 'b-2.png', 'c-3.png'])
  assert.equal(view.find({ type: 'Skeleton' }), null)
  pending[3]()
  await Promise.all([posted, updated])
  await view.settled()
  assert.deepEqual(sources(), ['a-1.png', 'b-4.png', 'c-3.png'])
  assert.deepEqual(view.errors, [])
})

test('宿主画不了图时只给文字，原因用后台返回的', () => {
  const reason = '当前 Orca 版本不支持在面板里显示图片，请点「打开」查看'
  assert.deepEqual(planImageView({ kind: 'image', reason }, false), { notice: reason })
  assert.deepEqual(planImageView({ kind: 'image', src: 'plans/a.png' }, false), {
    notice: '当前 Orca 版本不能在面板里显示图片'
  })
  assert.deepEqual(planImageView({ kind: 'image', src: 'plans/a.png' }, true), {
    src: 'plans/a.png'
  })
})

test('子任务没登记时看父任务的用例和结果，就地验收针对父任务', async () => {
  const products = [`orca=${'2'.repeat(40)}`]
  task.acceptance = { ref, products, by: 'Chen', at }
  const asked: unknown[] = []
  const started: unknown[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'acceptance.cases': (input) => {
        asked.push(input)
        return {
          ref,
          products: task.acceptance?.products ?? [],
          projectId: 'p1',
          projectRoot: '/Users/demo/work',
          cases: [{ id: 'T01', title: '父任务用例', scenario: null, manual: false }]
        }
      },
      'acceptance.start': (input) => {
        started.push(input)
        return {
          runId: 'r2',
          ref,
          products,
          state: 'running' as const,
          cases: {},
          passed: 0,
          failed: 0,
          total: 1,
          reasons: [],
          startedAt: at,
          finishedAt: null,
          evidenceDir: ''
        }
      },
      'acceptance.status': (input) => {
        asked.push(input)
        return {
          manualIds: [],
          manual: {},
          marksCorrupt: false,
          run: {
            runId: 'r1',
            ref,
            products,
            state: 'passed' as const,
            cases: { T01: { status: 'passed' as const, reason: '' } },
            passed: 1,
            failed: 0,
            total: 1,
            reasons: [],
            startedAt: at,
            finishedAt: at,
            evidenceDir: ''
          }
        }
      }
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  // 进度页只为步骤条读执行状态，不读清单。
  assert.deepEqual(asked, [{ taskId: 't1', subId: null }])
  asked.length = 0
  await view.select({ type: 'Tabs' }, 'acceptance')
  assert.deepEqual(asked, [
    { taskId: 't1', subId: null },
    { taskId: 't1', subId: null }
  ])
  assert.ok(view.find({ text: '✅ T01 父任务用例' }))
  assert.ok(view.find({ text: '来自父任务 T-1 的登记' }))

  await view.press({ type: 'Button', text: '重新验收' })
  assert.deepEqual(started, [{ taskId: 't1', subId: null }])
  assert.equal(view.find({ type: 'Tabs' })?.props.value, 'acceptance')
  assert.ok(view.find({ type: 'Button', text: '停止' }))

  // 重新登记后旧结果作废。
  task.acceptance = { ref, products: [`orca=${'3'.repeat(40)}`], by: 'Chen', at }
  await view.post('tasks.changed', { count: 1 })
  await acceptanceTick()
  await view.settled()
  assert.ok(view.find({ text: '○ T01 父任务用例' }))
  assert.deepEqual(view.errors, [])
})

test('重新登记后，晚回来的旧清单请求不盖掉新清单', async () => {
  const register = (digit: string): void => {
    task.acceptance = { ref, products: [`orca=${digit.repeat(40)}`], by: 'Chen', at }
  }
  register('2')
  const pending: (() => void)[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false }),
      'acceptance.cases': () => {
        const products = task.acceptance?.products ?? []
        const title = pending.length === 0 ? '旧用例' : '新用例'
        return new Promise((resolve) =>
          pending.push(() =>
            resolve({
              ref,
              products,
              projectId: 'p1',
              projectRoot: '/Users/demo/work',
              cases: [{ id: 'T01', title, scenario: null, manual: false }]
            })
          )
        )
      }
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  const selected = view.select({ type: 'Tabs' }, 'acceptance')
  await pause()
  register('3')
  const posted = view.post('tasks.changed', { count: 1 })
  await pause()
  const ticked = acceptanceTick()
  await pause()
  assert.equal(pending.length, 2)
  pending[1]()
  await pause()
  pending[0]()
  await Promise.all([selected, posted, ticked])
  await view.settled()
  assert.ok(view.find({ text: '○ T01 新用例' }))
})

test('同一登记重读清单时旧清单留着；失败给原因，重试先清掉旧错误；换了登记先清空', async () => {
  task.acceptance = { ref, products: [`orca=${'2'.repeat(40)}`], by: 'Chen', at }
  const pending: { done: (title: string) => void; fail: () => void }[] = []
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'tasks.progress': () => ({ subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: at }),
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false }),
      'acceptance.cases': () => {
        const products = task.acceptance?.products ?? []
        return new Promise((resolve, reject) =>
          pending.push({
            done: (title) =>
              resolve({
                ref,
                products,
                projectId: 'p1',
                projectRoot: '/Users/demo/work',
                cases: [{ id: 'T01', title, scenario: null, manual: false }]
              }),
            fail: () => reject(new Error('仓库读不到'))
          })
        )
      }
    }
  })
  const view = await mount(panelModule, { host, persisted: { plugin: detail } })
  panel = view
  // 请求挂着时不能 await 动作本身。
  const acts: Promise<unknown>[] = []
  const act = async (run: () => Promise<unknown>): Promise<void> => {
    acts.push(run())
    await pause()
  }
  const open = (): Promise<void> => act(() => view.select({ type: 'Tabs' }, 'acceptance'))
  const shows = (text: string): boolean => view.find({ text }) !== null

  await open()
  pending[0].done('第一版')
  await pause()
  await act(() => view.select({ type: 'Tabs' }, 'progress'))
  await open()
  assert.equal(pending.length, 2)
  assert.ok(shows('○ T01 第一版'))
  assert.equal(view.find({ type: 'Skeleton' }), null)
  pending[1].done('第二版')
  await pause()
  assert.ok(shows('○ T01 第二版'))

  await act(() => view.select({ type: 'Tabs' }, 'progress'))
  await open()
  pending[2].fail()
  await pause()
  assert.ok(shows('仓库读不到'))
  await act(() => view.press({ text: '重试' }))
  assert.equal(shows('仓库读不到'), false)
  assert.ok(view.find({ type: 'Skeleton' }))
  pending[3].done('第三版')
  await pause()

  task.acceptance = { ref, products: [`orca=${'3'.repeat(40)}`], by: 'Chen', at }
  await act(() => view.post('tasks.changed', { count: 1 }))
  await act(() => acceptanceTick())
  assert.equal(shows('○ T01 第三版'), false)
  assert.ok(view.find({ type: 'Skeleton' }))
  pending[4].done('第四版')
  await Promise.all(acts)
  await view.settled()
  assert.ok(shows('○ T01 第四版'))
})
