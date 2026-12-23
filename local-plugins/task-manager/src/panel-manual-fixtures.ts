// 人工用例的检查场景。
import type { AcceptanceManualMark } from './protocol'
import { bots, iso, registered, withSubtasks } from './panel-subtasks-fixtures'

const auto = { id: 'T01', title: '编号依次递增且删除后不回收', scenario: null, manual: false }
const manual = [
  { id: 'M01', title: '方案页排版清楚', scenario: null, manual: true },
  {
    id: 'M02',
    title: '面板拖到最窄时没有横向滚动条，长标题、标签和按钮都能换行显示，不会被挤出可见区域',
    scenario: {
      id: 'S19',
      category: '界面',
      precondition: '已装好本次的新包',
      action: '把右侧边栏拖到最窄',
      expected: '没有横向滚动条'
    },
    manual: true
  }
]

const run = {
  runId: 'run-4',
  ref: registered.ref,
  products: registered.products,
  state: 'passed' as const,
  cases: { T01: { status: 'passed' as const, reason: '' } },
  passed: 1,
  failed: 0,
  total: 1,
  reasons: [],
  startedAt: iso(-0.001),
  finishedAt: iso(0),
  evidenceDir: ''
}

function marks(corrupt: boolean): Record<string, AcceptanceManualMark> {
  return corrupt ? {} : { M01: { status: 'failed', reason: '表头和内容没对齐', at: iso(-0.01) } }
}

function scenario(options: { onlyManual?: boolean; corrupt?: boolean; failing?: boolean } = {}) {
  const cases = options.onlyManual ? manual : [auto, ...manual]
  return {
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'acceptance.cases': () => ({
        ref: registered.ref,
        products: registered.products,
        projectId: 'proj-1',
        projectRoot: '/Users/demo/work',
        cases
      }),
      'acceptance.status': () => ({
        run: options.onlyManual ? null : run,
        manualIds: ['M01', 'M02'],
        manual: marks(options.corrupt === true),
        marksCorrupt: options.corrupt === true
      })
    },
    persisted: {
      plugin: {
        acceptanceView: { taskId: 'id-T-3', subId: 'sub-2' },
        acceptanceOpenCases: { 'sub-2:M02': true },
        ...(options.failing ? { acceptanceFailDrafts: { 'sub-2:M02': '' } } : {})
      }
    }
  }
}

export const manualScenarios = {
  人工用例混合清单: scenario(),
  人工用例失败原因: scenario({ failing: true }),
  只有人工用例: scenario({ onlyManual: true }),
  人工标记读不出来: scenario({ corrupt: true })
}
