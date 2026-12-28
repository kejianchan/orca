import { defineFixture } from '../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { OrchestrationBoardDrawer } from './OrchestrationBoardDrawer'
import { OrchestrationBoardGraph } from './OrchestrationBoardGraph'
import { buildOrchestrationBoard, walkBoardNode, type BoardNode } from './orchestration-board-model'
import { boardManualActionsFrom } from './use-orchestration-board-manual-actions'

const NOW = Date.UTC(2026, 11, 28, 12)
const MIN = 60_000

const session = (sessionId: string, title: string): AiVaultSession =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture data fills only the fields the board reads.
  ({
    id: `row-${sessionId}`,
    sessionId,
    title,
    agent: 'claude',
    branch: 'feat/order-export',
    cwd: '/example/work',
    messageCount: 40,
    totalTokens: 250_000,
    updatedAt: new Date(NOW - 5 * MIN).toISOString()
  }) as AiVaultSession

const rel = (
  id: string,
  parent: string,
  child: string,
  ago: number,
  over: Partial<SessionRelationView>
): SessionRelationView => ({
  dispatchId: id,
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'claude', sessionId: child },
  recordedAt: NOW - ago * MIN,
  ...over
})

const review = (ago: number) => ({
  live: { status: 'completed' as const, awaiting: 'review' as const, endedAt: NOW - ago * MIN }
})

const RELATIONS: SessionRelationView[] = [
  rel('ctx_1c40', 'main', 'export', 600, {
    ...review(590),
    followUpDispatchId: 'ctx_2e77',
    reviewDecision: 'changes'
  }),
  rel('ctx_2e77', 'main', 'export', 500, {
    ...review(490),
    followUpDispatchId: 'ctx_7b52',
    reviewDecision: 'changes'
  }),
  rel('ctx_7b52', 'main', 'export', 2, { live: { status: 'dispatched' } }),
  rel('ctx_5a01', 'main', 'refund', 300, {
    ...review(280),
    followUpDispatchId: 'ctx_5d08',
    reviewDecision: 'undecided'
  }),
  rel('ctx_5d08', 'main', 'refund', 12, { live: { status: 'dispatched' } }),
  rel('ctx_3f1a', 'main', 'delivered', 120, {
    ...review(5),
    helperDecisions: [
      {
        dispatchId: 'ctx_a101',
        title: '验收用例（Oracle）',
        body: '导出超过 5 万行时，是分文件还是直接拒绝？用例先按「分文件」写，需要主人拍板。',
        at: NOW - 60 * MIN
      },
      {
        dispatchId: 'ctx_a102',
        title: '代码审查',
        body: '旧订单没有币种字段，导出时留空还是按人民币？',
        at: NOW - 50 * MIN
      }
    ]
  }),
  rel('ctx_a101', 'delivered', 'oracle', 100, {
    live: { status: 'completed', awaiting: 'reply', endedAt: NOW - 60 * MIN }
  }),
  rel('ctx_a102', 'delivered', 'auditor', 90, {
    live: { status: 'completed', awaiting: 'reply', endedAt: NOW - 50 * MIN }
  })
]

const SESSIONS = [
  session('main', 'Chen · 订单模块'),
  session('export', 'T-12 订单导出'),
  session('refund', 'T-14 退款审批'),
  session('delivered', 'T-15 订单导出：交付'),
  session('oracle', '验收用例（Oracle）'),
  session('auditor', '代码审查')
]

const ACTIONS = { openSession: () => {}, openDirectory: () => {}, copyResumeCommand: () => {} }

function Board({ selected }: { selected: string }): React.JSX.Element {
  const [root] = buildOrchestrationBoard(RELATIONS, SESSIONS, NOW)
  const nodes = new Map<string, BoardNode>()
  walkBoardNode(root.node, (node) => nodes.set(node.id, node))
  const node = nodes.get(selected)!
  return (
    <div className="flex h-[640px] bg-worktree-sidebar">
      <div className="flex min-w-0 flex-1">
        <OrchestrationBoardGraph
          root={root}
          now={NOW}
          filter={{ query: '', statuses: new Set() }}
          selectedId={node.id}
          collapsed={new Set()}
          fitVersion={0}
          manualActions={boardManualActionsFrom({})}
          onSelect={() => {}}
          onToggleCollapse={() => {}}
          onExpandAll={() => {}}
        />
      </div>
      <OrchestrationBoardDrawer
        node={node}
        parent={nodes.get('main') ?? null}
        now={NOW}
        actions={ACTIONS}
        manualActions={boardManualActionsFrom({})}
        onSelect={() => {}}
        onClose={() => {}}
        onHookBlockCleared={() => {}}
      />
    </div>
  )
}

const zh = () => setRendererUiLanguage('zh').then(() => undefined)

export const helperDecisions = defineFixture({
  width: 1280,
  render: () => <Board selected="delivered" />,
  interact: zh
})

export const changesHistory = defineFixture({
  width: 1280,
  render: () => <Board selected="export" />,
  interact: zh
})
