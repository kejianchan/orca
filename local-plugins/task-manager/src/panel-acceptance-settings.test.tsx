// 验收设置里容易悄悄坏掉的部分：识别不覆盖已填内容、保存后回到原来的用例页。
import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { Task } from './domain/task-model'
import type { AcceptanceProjectDraft } from './protocol'
import * as panelModule from './panel'

const at = '2026-12-01T00:00:00.000Z'
const ref = `qa@${'1'.repeat(40)}:cases/demo`
const products = [`orca=${'2'.repeat(40)}`]
const task: Task = {
  id: 't1',
  key: 'T-1',
  title: '任务追踪',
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
  acceptance: { ref, products, by: 'Chen', at },
  createdAt: at,
  updatedAt: at
}

const found: AcceptanceProjectDraft = {
  root: '/Users/demo/other',
  qaName: 'qa',
  qaPath: '/Users/demo/work/.qa',
  casesDir: 'cases',
  profile: 'orca',
  envFile: '/Users/demo/.qa/demo.env',
  runnerSource: 'https://example.com/home/runner.git',
  runnerSha: '3'.repeat(40),
  evidenceDir: ''
}

let panel: TestPanel | undefined
afterEach(async () => {
  await panel?.unmount()
  panel = undefined
})

test('「去设置」后识别不覆盖已填内容，保存后回到原来的用例页并重新列出', async () => {
  let saved: AcceptanceProjectDraft | undefined
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false }),
      'acceptance.cases': () => {
        if (!saved) {
          throw Object.assign(new Error('还没有设置'), { code: 'project_unset' })
        }
        return {
          ref,
          products,
          projectId: 'p1',
          projectRoot: '/Users/demo/work',
          cases: [{ id: 'T01', title: '唯一用例', scenario: null, manual: false }]
        }
      },
      'acceptance.detect': () => found,
      'acceptance.saveProject': ({ project }) => {
        saved = project
        return { id: 'p1', ...project, updatedAt: at }
      }
    }
  })
  panel = await mount(panelModule, {
    host,
    persisted: { plugin: { acceptanceView: { taskId: 't1', subId: null } } }
  })
  await panel.settled()
  await panel.press({ text: '去设置' })
  await panel.type({ label: '项目根目录' }, '~/work', { replace: true })
  await panel.type({ label: '环境配置' }, 'mine', { replace: true })
  await panel.press({ text: '识别' })
  await panel.press({ text: '保存' })
  assert.deepEqual(saved, {
    ...found,
    root: '~/work',
    profile: 'mine',
    qaPath: '~/work/.qa',
    envFile: '~/.qa/demo.env'
  })
  assert.ok(panel.find({ text: '‹ 返回 T-1' }))
  assert.ok(panel.find({ text: /T01 唯一用例/ }))
})

const project = { id: 'p1', ...found, updatedAt: at }

const mountSettings = async (
  settings: unknown,
  requests: NonNullable<Parameters<typeof mockHost>[0]>['requests']
): Promise<TestPanel> => {
  const host = mockHost({
    requests: {
      'tasks.list': () => ({ tasks: [task] }),
      'tasks.bots': () => ({ bots: [] }),
      ...requests
    }
  })
  const mounted = await mount(panelModule, {
    host,
    persisted: { plugin: { acceptanceSettings: settings } }
  })
  await mounted.settled()
  return mounted
}

test('列表只给非默认目录多一行；添加预填 cases；后台报错落在用例目录下', async () => {
  panel = await mountSettings(
    { form: null },
    {
      'acceptance.projects': () => ({
        projects: [project, { ...project, id: 'p2', casesDir: 'qa/automation/cases' }],
        suggestions: []
      }),
      'acceptance.saveProject': () => {
        throw new Error('用例目录：最后一级须为 cases，例如 qa/automation/cases')
      }
    }
  )
  assert.ok(panel.find({ text: '用例目录 qa/automation/cases' }))
  assert.equal(panel.find({ text: '用例目录 cases' }), null)
  await panel.press({ text: '添加' })
  assert.ok(panel.find({ text: '相对用例仓库的目录，默认 cases' }))
  await panel.press({ text: '保存' })
  assert.ok(panel.find({ text: '最后一级须为 cases，例如 qa/automation/cases' }))
  assert.equal(panel.find({ text: '相对用例仓库的目录，默认 cases' }), null)
})

test('升级前存下的未完成表单没有用例目录：能打开和保存', async () => {
  const { casesDir: _, ...values } = found
  let saved: AcceptanceProjectDraft | undefined
  panel = await mountSettings(
    { form: { token: 1, id: null, values, fromSetup: false, error: null } },
    {
      'acceptance.projects': () => ({ projects: [], suggestions: [] }),
      'acceptance.saveProject': (input) => {
        saved = input.project
        return project
      }
    }
  )
  assert.ok(panel.find({ label: '用例目录' }))
  await panel.press({ text: '保存' })
  assert.equal(saved?.casesDir, 'cases')
})

test('读不到清单时同时给「查看设置」和「重试」；清单格式不对不给', async () => {
  for (const [message, linked] of [
    ['读不到验收用例：…。请核对「验收设置」里的用例目录（现在是 cases）', true],
    ['读不到验收用例：manifest.json 不是合法 JSON', false]
  ] as const) {
    const host = mockHost({
      requests: {
        'tasks.list': () => ({ tasks: [task] }),
        'tasks.bots': () => ({ bots: [] }),
        'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false }),
        'acceptance.cases': () => {
          throw Object.assign(new Error(message), { code: 'cases_unavailable' })
        }
      }
    })
    panel = await mount(panelModule, {
      host,
      persisted: { plugin: { acceptanceView: { taskId: 't1', subId: null } } }
    })
    await panel.settled()
    assert.ok(panel.find({ text: '重试' }))
    assert.equal(Boolean(panel.find({ text: '查看设置' })), linked, message)
    await panel.unmount()
    panel = undefined
  }
})
