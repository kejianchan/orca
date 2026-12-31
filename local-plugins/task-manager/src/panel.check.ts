// `orca plugin check` / `plugin shot --scenario` 用的状态。tasks.list 一律用 requests 桩，
// 不会读写真实的 tasks.json。日期相对「今天」生成，逾期 / 今天到期始终成立。
import { defineCheck } from 'orca/testing'
import type { Task } from './domain/task-model'
import { dispatchScenarios } from './panel-card-dispatches-fixtures'
import { formatLocalDate } from './domain/task-rules'
import { manualScenarios } from './panel-manual-fixtures'
import { planReviewScenarios } from './panel-plan-review-fixtures'
import { settingsScenarios } from './panel-settings-fixtures'
import { subtaskListScenarios } from './panel-subtask-list-fixtures'
import { subtaskTabScenarios } from './panel-subtask-tabs-fixtures'
import { subtaskScenarios } from './panel-subtasks-fixtures'
import { syncScenarios } from './panel-sync-fixtures'

const DAY = 86_400_000
const now = Date.now()
const day = (offset: number): string => formatLocalDate(new Date(now + offset * DAY))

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
    createdAt: new Date(now - 3 * DAY).toISOString(),
    updatedAt: new Date(now - DAY).toISOString(),
    ...over
  }
}

const sample: Task[] = [
  task({
    key: 'T-1',
    title: '订单导出支持 Excel',
    source: '张三',
    priority: 'high',
    status: 'doing',
    planDate: day(-5),
    dueDate: day(-2),
    description: '导出时带上**筛选条件**，大于 1 万行走异步。\n\n- 表头中文\n- 金额两位小数'
  }),
  task({
    key: 'T-2',
    title: '报表增加合计行',
    source: '李四',
    priority: 'medium',
    dueDate: day(0)
  }),
  task({
    key: 'T-3',
    title: '登录页文案调整',
    source: '王五',
    priority: 'low',
    status: 'review',
    dueDate: day(6)
  }),
  task({ key: 'T-4', title: '补充接口文档', priority: 'medium' }),
  task({
    key: 'T-5',
    title: '已上线的旧需求',
    source: '赵六',
    priority: 'high',
    status: 'done',
    dueDate: day(-9)
  }),
  task({
    key: 'T-6',
    title: '放弃的方案',
    source: '张三',
    priority: 'low',
    status: 'cancelled',
    dueDate: day(-1)
  })
]

const bots = [
  { name: 'Chen', agent: 'claude', specialty: '前端', paused: false },
  { name: 'Starting Bot', agent: 'claude', specialty: '', paused: false },
  { name: 'Dora', agent: 'codex', specialty: '', paused: true }
]
const iso = (offset: number): string => new Date(now + offset * DAY).toISOString()

const assigned: Task[] = [
  task({
    key: 'T-1',
    title: '订单导出支持 Excel',
    source: '张三',
    priority: 'high',
    status: 'review',
    dueDate: day(2),
    assignee: 'Chen',
    assignHistory: [
      { bot: 'Dora', at: iso(-2.5) },
      { bot: 'Chen', at: iso(-2) }
    ],
    activity: [
      {
        at: iso(-2.5),
        by: '主人',
        action: 'assign',
        from: null,
        to: 'Dora',
        note: '状态由「待处理」自动转为「进行中」'
      },
      { at: iso(-2), by: '主人', action: 'assign', from: 'Dora', to: 'Chen', note: '' },
      {
        at: iso(-1),
        by: 'Chen',
        action: 'status',
        from: 'todo',
        to: 'review',
        note: '导出已完成，请验收'
      }
    ]
  }),
  task({ key: 'T-2', title: '报表增加合计行', source: '李四', dueDate: day(1) }),
  task({
    key: 'T-3',
    title: '登录页文案调整',
    status: 'doing',
    assignee: 'Dora',
    assignHistory: [{ bot: 'Dora', at: iso(-1) }]
  })
]

const noProgress = { subtasks: {}, unclassified: [], acceptance: {}, fetchedAt: iso(0) }
const withTasks = (tasks: Task[]) => ({
  requests: {
    'tasks.list': () => ({ tasks }),
    'tasks.bots': () => ({ bots }),
    'tasks.progress': () => noProgress
  }
})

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

const releasing: Task[] = [
  task({
    key: 'T-3',
    title: '订单导出支持 Excel',
    source: '张三',
    priority: 'high',
    status: 'release',
    needsRelease: true,
    assignee: 'Chen',
    dueDate: day(2),
    description: '导出时带上筛选条件。'
  }),
  task({ key: 'T-4', title: '报表增加合计行', status: 'review', needsRelease: true })
]

export default defineCheck({
  ...subtaskScenarios,
  ...subtaskListScenarios,
  ...dispatchScenarios,
  ...subtaskTabScenarios,
  ...settingsScenarios,
  ...manualScenarios,
  ...syncScenarios,
  ...planReviewScenarios,
  空列表: withTasks([]),
  有数据: {
    ...withTasks(sample),
    persisted: { plugin: { 'filter.status': 'all', expanded: { 'id-T-1': true } } }
  },
  默认筛选未完成: withTasks(sample),
  新建表单: { ...withTasks(sample), persisted: { plugin: { draft: blank } } },
  编辑表单: {
    ...withTasks(sample),
    persisted: {
      plugin: {
        draft: {
          ...blank,
          id: 'id-T-1',
          title: '订单导出支持 Excel',
          source: '张三',
          priority: 'high',
          status: 'doing',
          planDate: day(-5),
          dueDate: day(-2),
          description: '导出时带上筛选条件'
        }
      }
    }
  },
  待发布卡片: withTasks(releasing),
  待发布卡片展开: {
    ...withTasks(releasing),
    persisted: { plugin: { expanded: { 'id-T-3': true } } }
  },
  发版任务编辑表单: {
    ...withTasks(releasing),
    persisted: {
      plugin: {
        draft: {
          ...blank,
          id: 'id-T-3',
          title: '订单导出支持 Excel',
          priority: 'high',
          status: 'release',
          needsRelease: true
        }
      }
    }
  },
  校验错误: {
    ...withTasks(sample),
    persisted: { plugin: { draft: { ...blank, dueDate: '2026-13-40', error: '请填写标题' } } }
  },
  日期错误: {
    ...withTasks(sample),
    persisted: {
      plugin: {
        draft: {
          ...blank,
          title: '订单导出',
          dueDate: '2026-13-40',
          error: '截止日期格式不对，请填 YYYY-MM-DD（如 2026-12-25）'
        }
      }
    }
  },
  删除确认态: {
    ...withTasks(sample),
    persisted: {
      plugin: { deleteArm: { id: 'id-T-2', at: Date.now() }, expanded: { 'id-T-2': true } }
    }
  },
  已指派任务: withTasks(assigned),
  Bot列表获取失败: {
    requests: {
      'tasks.list': () => ({ tasks: assigned }),
      'tasks.bots': () => {
        throw Object.assign(new Error('读取 Bot 列表失败，请确认 Orca 正在运行'), {
          code: 'orca_unavailable'
        })
      }
    }
  },
  旧版Orca: {
    requests: {
      'tasks.list': () => ({ tasks: assigned }),
      'tasks.bots': () => {
        throw Object.assign(new Error('当前 Orca 版本不支持指派，请更新 Orca'), {
          code: 'orca_outdated'
        })
      }
    }
  },
  Bot列表为空: {
    requests: { 'tasks.list': () => ({ tasks: assigned }), 'tasks.bots': () => ({ bots: [] }) }
  },
  展开详情: {
    ...withTasks(assigned),
    persisted: { plugin: { 'filter.status': 'all', expanded: { 'id-T-1': true } } }
  },
  长名字Bot已指派: withTasks([
    task({
      key: 'T-1',
      title: '订单导出支持 Excel、CSV，大于一万行时改走异步任务并邮件通知',
      priority: 'high',
      status: 'doing',
      dueDate: day(-2),
      assignee: 'Starting Bot',
      assignHistory: [{ bot: 'Starting Bot', at: iso(-1) }]
    })
  ]),
  指派给筛选: {
    ...withTasks(assigned),
    persisted: { plugin: { 'filter.status': 'all', 'filter.assignee': 'bot:Dora' } }
  },
  读取失败: {
    requests: {
      'tasks.list': () => ({
        tasks: [],
        error:
          '任务数据文件已损坏（不是合法 JSON），为避免丢数据未做任何修改。可把同目录的 tasks.json.bak 复制为 tasks.json 恢复。'
      })
    }
  }
})
