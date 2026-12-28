// 子任务相关的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import type { SubTask, Task } from './domain/task-model'

const DAY = 86_400_000
const now = Date.now()
export const iso = (offset: number): string => new Date(now + offset * DAY).toISOString()
export const bots = [
  { name: 'Chen', agent: 'claude', specialty: '前端', paused: false },
  { name: 'Starting Bot', agent: 'claude', specialty: '', paused: false }
]
const blank = {
  id: null,
  title: '',
  source: '',
  priority: 'medium',
  status: 'todo',
  planDate: '',
  dueDate: '',
  description: '',
  error: ''
}

export function task(over: Partial<Task> & Pick<Task, 'key' | 'title'>): Task {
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
    createdAt: iso(-3),
    updatedAt: iso(-1),
    ...over
  }
}

export function subtask(seq: number, title: string, over: Partial<SubTask> = {}): SubTask {
  return {
    id: `sub-${seq}`,
    key: `T-3.${seq}`,
    title,
    description: '',
    status: 'todo',
    stage: null,
    assignee: null,
    assignHistory: [],
    progress: null,
    dispatches: [],
    acceptance: null,
    activity: [],
    createdAt: iso(-2),
    updatedAt: iso(-1),
    ...over
  }
}

export const sha = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d'
export const registered = {
  ref: `qa@${sha}:cases/task-subtasks`,
  products: [`orca=${sha}`],
  by: 'Chen',
  at: iso(-0.1)
}

export const withSubtasks: Task[] = [
  task({
    key: 'T-3',
    title: 'Orca任务追踪功能开发',
    priority: 'high',
    status: 'doing',
    assignee: 'Chen',
    description: '子任务与开发进度。',
    subtasks: [
      subtask(1, '子任务数据与命令', { status: 'done' }),
      subtask(2, '开发进度：派发状态、阶段条与验收结果展示', {
        status: 'doing',
        stage: 'test',
        assignee: 'Starting Bot',
        description: '在详情里看到**进度**与记录。',
        progress: { note: '面板已完成，在跑交互测试', by: 'Starting Bot', at: iso(-0.002) },
        acceptance: registered,
        activity: [
          { at: iso(-2), by: '主人', action: 'create', from: null, to: 'todo', note: '' },
          { at: iso(-1), by: 'Chen', action: 'progress', from: 'dev', to: 'test', note: '开始联调' }
        ]
      }),
      subtask(3, '文档', { status: 'review' })
    ]
  }),
  task({
    key: 'T-4',
    title: '全部做完的任务',
    status: 'doing',
    subtasks: [subtask(1, '唯一子任务', { status: 'done' })]
  }),
  task({ key: 'T-5', title: '没有子任务的旧任务' })
]

export const view = (over: {
  dispatchId: string
  title: string
  state: 'running' | 'handed_on' | 'failed' | 'review'
  reason?: string
  lastActivity?: string
  reportPath?: string
}) => ({
  workspace: 'feat-task-subtasks',
  reason: '',
  lastActivity: '',
  reportPath: '',
  startedAt: iso(-1),
  endedAt: null,
  linked: false,
  ...over
})

export const progress = {
  subtasks: {
    'sub-2': [
      view({
        dispatchId: 'ctx_a',
        title: '修复刷新问题',
        state: 'running',
        lastActivity: '3m ago'
      }),
      view({
        dispatchId: 'ctx_b',
        title: '实现进度面板以及所有的交互细节与边界情况处理',
        state: 'handed_on',
        reportPath: '~/Documents/workspace/demo/reports/delivery-report.md'
      }),
      view({ dispatchId: 'ctx_c', title: '旧的尝试', state: 'failed', reason: '进程异常退出' })
    ]
  },
  unclassified: [
    view({ dispatchId: 'ctx_d', title: '修复列表刷新时闪烁的问题', state: 'running' })
  ],
  acceptance: {
    'sub-2': {
      ref: registered.ref,
      products: registered.products,
      status: 'PASS' as const,
      passed: 16,
      failed: 0,
      expected: 16,
      reasons: [],
      source: 'panel' as const,
      runId: 'run-1',
      finishedAt: iso(-0.01),
      evidenceDir: ''
    },
    'id-T-3': {
      ref: registered.ref,
      products: registered.products,
      status: 'BLOCKED' as const,
      passed: 0,
      failed: 0,
      expected: 16,
      reasons: ['依赖服务没有启动'],
      source: 'terminal' as const,
      runId: 'run-2',
      finishedAt: iso(-0.01),
      evidenceDir: ''
    }
  },
  fetchedAt: iso(0)
}

export const subtaskScenario = (plugin: Record<string, unknown>) => ({
  requests: {
    'tasks.list': () => ({ tasks: withSubtasks }),
    'tasks.bots': () => ({ bots }),
    'tasks.progress': () => progress,
    // 步骤条在详情的任何标签页都读执行状态。
    'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false })
  },
  persisted: { plugin }
})

const cases = [
  {
    id: 'T01',
    title: '旧数据由新版读取后子任务与进度保持原样，不丢任何字段',
    scenario: {
      id: 'S01',
      category: '数据',
      precondition: '有一份旧版任务数据',
      action: '用新版打开面板',
      expected: '任务原样显示'
    },
    manual: false
  },
  { id: 'T02', title: '编号依次递增且删除后不回收', scenario: null, manual: false },
  { id: 'T03', title: '两个子任务分别派给不同的 Bot', scenario: null, manual: false }
]

type CaseStatus = 'pending' | 'passed' | 'failed' | 'not_run'
export const run = (
  state: 'running' | 'failed' | 'blocked',
  statuses: CaseStatus[],
  reasons: string[] = []
) => ({
  runId: 'run-3',
  ref: registered.ref,
  products: registered.products,
  state,
  cases: Object.fromEntries(
    cases.map((item, index) => [
      item.id,
      {
        status: statuses[index],
        reason:
          statuses[index] === 'failed' ? '期望 T-3.3，实际 T-3.2\n位置 /Users/demo/a.test.ts' : ''
      }
    ])
  ),
  passed: statuses.filter((status) => status === 'passed').length,
  failed: statuses.filter((status) => status === 'failed').length,
  total: cases.length,
  reasons,
  startedAt: iso(-0.0001),
  finishedAt: state === 'running' ? null : iso(0),
  evidenceDir: '/Users/demo/Library/Application Support/orca/task-manager/acceptance-runs/run-3'
})

export const casesScenario = (current: ReturnType<typeof run> | null) => {
  const base = subtaskScenario({ acceptanceView: { taskId: 'id-T-3', subId: 'sub-2' } })
  return {
    ...base,
    requests: {
      ...base.requests,
      'acceptance.cases': () => ({
        ref: registered.ref,
        products: registered.products,
        projectId: 'proj-1',
        projectRoot: '/Users/demo/Documents/workspace/demo',
        cases
      }),
      'acceptance.status': () => ({ run: current, manualIds: [], manual: {}, marksCorrupt: false })
    }
  }
}

/** 已发布（没有「添加」）、已取消（置灰并写原因）、已完成未发布（能添加）三种卡片。 */
const closedScenario = () => {
  const tasks = withSubtasks.map((item) =>
    item.id === 'id-T-3'
      ? { ...item, status: 'done' as const, needsRelease: true }
      : { ...item, status: item.id === 'id-T-4' ? ('cancelled' as const) : ('done' as const) }
  )
  const base = subtaskScenario({
    'filter.status': 'all',
    expanded: { 'id-T-3': true, 'id-T-4': true }
  })
  return { ...base, requests: { ...base.requests, 'tasks.list': () => ({ tasks }) } }
}

export const subtaskScenarios = {
  子任务区已发布与已取消: closedScenario(),
  用例页未开始: casesScenario(null),
  用例页执行中: casesScenario(run('running', ['passed', 'pending', 'pending'])),
  用例页有失败: casesScenario(run('failed', ['passed', 'failed', 'not_run'], ['1 条用例失败'])),
  用例页没跑成: casesScenario(
    run('blocked', ['not_run', 'not_run', 'not_run'], ['依赖服务没有启动'])
  ),
  用例清单读取失败: {
    ...subtaskScenario({ acceptanceView: { taskId: 'id-T-3', subId: 'sub-2' } }),
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'acceptance.cases': () => {
        throw new Error('读不到验收用例：仓库未登记')
      },
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false })
    }
  },
  子任务卡片: subtaskScenario({}),
  子任务展开: subtaskScenario({ expanded: { 'id-T-3': true } }),
  子任务详情: subtaskScenario({ detail: { taskId: 'id-T-3', subId: 'sub-2' } }),
  子任务详情进度失败: {
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'tasks.progress': () => {
        throw new Error('超时')
      },
      'acceptance.status': () => ({ run: null, manualIds: [], manual: {}, marksCorrupt: false })
    },
    persisted: { plugin: { detail: { taskId: 'id-T-3', subId: 'sub-2' } } }
  },
  添加子任务表单: subtaskScenario({ draft: { ...blank, sub: { taskId: 'id-T-3', subId: null } } })
}
