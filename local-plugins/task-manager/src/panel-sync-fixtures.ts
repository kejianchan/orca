// `orca plugin check` / `plugin shot --scenario` 的验收同步场景；请求全部打桩。
import type { SyncItem, SyncStatus } from './protocol'

const pending: SyncItem[] = Array.from({ length: 13 }, (_, i) => ({
  dispatchId: `ctx_demo_${i + 1}`,
  title:
    i === 0
      ? '把订单导出改成异步任务并在完成后发邮件通知，顺带补齐金额两位小数'
      : `实施 T-${i + 1}`,
  subtasks: [
    { key: `T-${i + 1}.1`, title: i === 0 ? '订单导出支持大于一万行的异步处理' : '调整界面' }
  ],
  endedAt: new Date(2026, 11, 20, 14, i).toISOString(),
  doneBy: ['主人', '用例全部通过', 'Dev Bot'][i % 3]
}))

const scenario = (status: SyncStatus, settings: boolean) => ({
  requests: {
    'tasks.list': () => ({ tasks: [] }),
    'tasks.bots': () => ({ bots: [] }),
    'acceptance.projects': () => ({ projects: [], suggestions: [] }),
    'sync.status': () => status
  },
  ...(settings ? { persisted: { plugin: { acceptanceSettings: { form: null } } } } : {})
})

const many: SyncStatus = { state: 'ok', pending, backfilled: pending.slice(0, 1) }

export const syncScenarios = {
  验收同步提示: scenario(many, false),
  验收同步十三条: scenario(many, true),
  验收同步没权限: scenario({ state: 'denied', pending: [], backfilled: [] }, true)
}
