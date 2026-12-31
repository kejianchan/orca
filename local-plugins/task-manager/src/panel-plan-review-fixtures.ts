// 方案确认各状态的 `orca plugin check` / `shot` 场景，数据都是虚构的。
import { set } from 'orca'
import type { PlanReview, SubTask } from './domain/task-model'
import { reviewFormsAtom } from './panel-plan-review-state'
import { detailTabAtom } from './panel-state'
import { iso, subtaskScenario, withSubtasks } from './panel-subtasks-fixtures'

const at = iso(-0.01)
const root = '/Users/demo/Documents/workspace/demo/openspec/specs/indicator-tag'
const file = (id: string, kind: 'text' | 'image', path: string) => ({
  id,
  kind,
  path: `${root}/${path}`,
  by: 'Chen',
  at
})
const files = [
  file('f1', 'text', 'spec/contract.md'),
  file('f2', 'text', 'spec/a-very-long-contract-file-name-that-has-to-truncate-or-wrap.md'),
  file('f3', 'text', 'prototype/indicator-tag.html'),
  file('f4', 'image', 'prototype/indicator-list.png')
]
const plan = { path: files[0].path, by: 'Chen', at, files }
const submitted = { at, by: 'Chen', note: '指标标签：标签单独建表，指标可打多个标签' }
const reason = '标签要支持停用，不能只有删除。\n「设置标签」弹窗里没看到批量设置，请补上。'
const rejected = { at, bot: 'Chen', reason, files: [] }
const waiting: PlanReview = { state: 'submitted', submitted }

function scenario(
  over: Partial<SubTask>,
  { tab = 'plan', form }: { tab?: string | null; form?: 'confirm' | 'reject' } = {}
) {
  const tasks = withSubtasks.map((item) => ({
    ...item,
    ...(item.subtasks && {
      subtasks: item.subtasks.map((sub) =>
        sub.id === 'sub-2'
          ? { ...sub, stage: 'plan' as const, assignee: 'Chen', plan, ...over }
          : sub
      )
    })
  }))
  const base = subtaskScenario({ detail: { taskId: 'id-T-3', subId: 'sub-2' } })
  return {
    ...base,
    // tab 为 null = 停在任务列表。
    persisted: tab ? base.persisted : { plugin: { expanded: { 'id-T-3': true } } },
    requests: {
      ...base.requests,
      'tasks.list': () => {
        // 标签页和意见框不持久化，场景没法预置：读任务列表时顺手切过去。
        if (tab) {
          set(detailTabAtom, tab)
        }
        if (form) {
          const draft = form === 'reject' ? reason : ''
          set(reviewFormsAtom, {
            'sub-2': { mode: form, version: 'v', draft, busy: false, error: '' }
          })
        }
        return { tasks, planReviewSince: iso(-30) }
      },
      'subtasks.plan': () => ({
        plan: {
          ...plan,
          version: 'v',
          files: files.map((item) => ({ ...item, openable: true }))
        }
      }),
      'subtasks.planFile': () => ({ kind: 'image' as const, src: 'plans/sub-2/f4.png' })
    }
  }
}

export const planReviewScenarios = {
  方案待确认列表: scenario({ planReview: waiting }, { tab: null }),
  方案待确认: scenario({ planReview: waiting }),
  方案待确认原型页: scenario({ planReview: waiting }, { tab: 'prototype' }),
  方案确认框: scenario({ planReview: waiting }, { form: 'confirm' }),
  方案打回意见框: scenario({ planReview: waiting }, { form: 'reject' }),
  方案已打回: scenario({ planReview: { state: 'rejected', submitted, rejected } }),
  方案已确认: scenario({
    planReview: {
      state: 'approved',
      submitted,
      approved: { at, notice: { state: 'failed', at, bot: 'Chen', reason: 'Bot 已暂停' } }
    }
  }),
  方案没确认就进开发: scenario({ stage: 'dev', planReview: waiting })
}
