// `orca plugin check` / `plugin shot --scenario` 用的状态。tasks.list 一律用 requests 桩，
// 不会读写真实的 tasks.json。日期相对「今天」生成，逾期 / 今天到期始终成立。
import { defineCheck } from 'orca/testing'
import type { Task } from './domain/task-model'
import { formatLocalDate } from './domain/task-rules'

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

const withTasks = (tasks: Task[]) => ({ requests: { 'tasks.list': () => ({ tasks }) } })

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

export default defineCheck({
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
    persisted: { plugin: { deleteArm: { id: 'id-T-2', at: Date.now() } } }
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
