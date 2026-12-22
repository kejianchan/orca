// 子任务相关的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import type { SubTask, Task } from './domain/task-model'

const DAY = 86_400_000
const now = Date.now()
const iso = (offset: number): string => new Date(now + offset * DAY).toISOString()
const bots = [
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

function task(over: Partial<Task> & Pick<Task, 'key' | 'title'>): Task {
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

function subtask(seq: number, title: string, over: Partial<SubTask> = {}): SubTask {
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

const sha = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d'
const registered = {
  ref: `qa@${sha}:cases/task-subtasks`,
  products: [`orca=${sha}`],
  by: 'Chen',
  at: iso(-0.1)
}

const withSubtasks: Task[] = [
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

const view = (over: {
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

const progress = {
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
      runId: 'run-2',
      finishedAt: iso(-0.01),
      evidenceDir: ''
    }
  },
  fetchedAt: iso(0)
}

const subtaskScenario = (plugin: Record<string, unknown>) => ({
  requests: {
    'tasks.list': () => ({ tasks: withSubtasks }),
    'tasks.bots': () => ({ bots }),
    'tasks.progress': () => progress
  },
  persisted: { plugin }
})

export const subtaskScenarios = {
  子任务卡片: subtaskScenario({}),
  子任务展开: subtaskScenario({ expanded: { 'id-T-3': true } }),
  子任务详情: subtaskScenario({ detail: { taskId: 'id-T-3', subId: 'sub-2' } }),
  子任务详情进度失败: {
    requests: {
      'tasks.list': () => ({ tasks: withSubtasks }),
      'tasks.bots': () => ({ bots }),
      'tasks.progress': () => {
        throw new Error('超时')
      }
    },
    persisted: { plugin: { detail: { taskId: 'id-T-3', subId: 'sub-2' } } }
  },
  添加子任务表单: subtaskScenario({ draft: { ...blank, sub: { taskId: 'id-T-3', subId: null } } })
}
