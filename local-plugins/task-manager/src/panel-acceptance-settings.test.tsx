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
  profile: 'orca',
  envFile: '/Users/demo/.qa/demo.env',
  runnerSource: 'https://example.com/home/runner.git',
  runnerSha: '3'.repeat(40)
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
