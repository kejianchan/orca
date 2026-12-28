import { boardManualActionsFrom } from './use-orchestration-board-manual-actions'
import React, { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { SessionHookBlock } from '../../../../shared/session-relations/session-hook-block'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { RailPageHeader } from '@/components/rail-page/RailPageHeader'
import { OrchestrationBoardDrawer } from './OrchestrationBoardDrawer'
import { OrchestrationBoardGraph } from './OrchestrationBoardGraph'
import { OrchestrationBoardRootList } from './OrchestrationBoardRootList'
import { buildOrchestrationBoard, walkBoardNode, type BoardNode } from './orchestration-board-model'

const NOW = Date.UTC(2026, 11, 8, 12)
const HOUR = 3_600_000
const MIN = 60_000

// Clearly invented sessions: the board's shape only, no product data.
function session(sessionId: string, title: string, over: Partial<AiVaultSession>): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture data fills only the fields the board reads.
  return {
    id: `row-${sessionId}`,
    sessionId,
    title,
    agent: 'claude',
    model: 'example-model',
    branch: 'feat/example',
    cwd: '/example/work',
    messageCount: 40,
    totalTokens: 250_000,
    createdAt: new Date(NOW - 3 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 5 * MIN).toISOString(),
    modifiedAt: new Date(NOW - 5 * MIN).toISOString(),
    ...over
  } as AiVaultSession
}

const rel = (
  parent: string,
  child: string,
  agent: string,
  at: number,
  over: Partial<SessionRelationView> = {}
): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent, sessionId: child },
  dispatchId: `dsp_${child}`,
  recordedAt: NOW - at,
  ...over
})

const SESSIONS = [
  session('main', 'Example coordinator', { messageCount: 214, totalTokens: 1_820_000 }),
  session('c1', 'Backend task', { branch: 'feat/backend' }),
  session('g1', 'Review migration', { agent: 'codex', model: 'example-codex', messageCount: 18 }),
  session('g2', 'Frontend page', { branch: 'feat/frontend' }),
  session('c2', 'Export feature', { agent: 'codex', model: 'example-codex' }),
  session('c3', 'Fix callback', { branch: 'fix/callback' }),
  session('c4', 'Audit changes', { agent: 'codex', messageCount: 1, totalTokens: 4_000 }),
  session('c5', 'Investigate board status', { branch: 'fix/board-status' }),
  session('old', 'Earlier coordinator', { updatedAt: new Date(NOW - 50 * HOUR).toISOString() }),
  ...[
    ['release', 'Release coordinator'],
    ['busy', 'Lead still working'],
    ['busy-sub', 'Reported sub-task'],
    ['gone', 'Lead was stopped'],
    ['gone-sub', 'Left behind sub-task'],
    ['shut', 'Closed item task'],
    ['signed', 'Accepted lead'],
    ['signed-sub', 'Settled with lead']
  ].map(([id, title]) => session(id, title, { updatedAt: new Date(NOW - 30 * MIN).toISOString() }))
]

const RELATIONS: SessionRelationView[] = [
  rel('main', 'c1', 'claude', 4 * HOUR, { live: { status: 'dispatched' } }),
  rel('c1', 'g1', 'codex', 3 * HOUR, { live: { status: 'completed', endedAt: NOW - 2 * HOUR } }),
  rel('c1', 'g2', 'claude', 90 * MIN, {
    live: { status: 'dispatched', pendingQuestion: 'Should points expire per calendar year?' }
  }),
  rel('main', 'c2', 'codex', 4 * HOUR, {
    finalState: { status: 'completed', endedAt: NOW - 2 * HOUR }
  }),
  // A follow-up to the same worker, finished and waiting on the user's acceptance.
  rel('main', 'c2', 'codex', 100 * MIN, {
    dispatchId: 'dsp_c2_followup',
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR }
  }),
  rel('main', 'c3', 'claude', 3 * HOUR, {
    live: { status: 'circuit_broken', failureReason: 'Tests failed three times in a row' }
  }),
  rel('main', 'c4', 'codex', 8 * MIN, { live: { status: 'pending' } }),
  rel('main', 'c5', 'claude', 2 * HOUR, {
    live: { status: 'failed', failureReason: 'stopped', endedAt: NOW - 90 * MIN },
    manualState: {
      status: 'completed',
      markedAt: NOW - 30 * MIN,
      source: 'board',
      previous: { status: 'failed', failureReason: 'stopped' }
    }
  }),
  // Sub-sessions settling with their parent: reported, left behind, closed by items, accepted with the parent.
  rel('release', 'busy', 'claude', 3 * HOUR, { live: { status: 'dispatched' } }),
  rel('busy', 'busy-sub', 'claude', 2 * HOUR, {
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR }
  }),
  rel('release', 'gone', 'claude', 3 * HOUR, {
    live: { status: 'failed', failureReason: 'stopped', endedAt: NOW - 40 * MIN }
  }),
  rel('gone', 'gone-sub', 'claude', 2 * HOUR, {
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR }
  }),
  rel('release', 'shut', 'claude', 2 * HOUR, {
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR },
    items: [{ uid: 'item-1', number: 1, title: 'Example item', status: 'done', ownerBotId: 'bot' }]
  }),
  rel('release', 'signed', 'claude', 3 * HOUR, {
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - 50 * MIN },
    acceptance: {
      kind: 'accepted',
      awaiting: 'review',
      at: NOW - 20 * MIN,
      by: 'plugin:local.task-manager',
      source: 'cli'
    }
  }),
  rel('signed', 'signed-sub', 'claude', 2 * HOUR, {
    live: { status: 'completed', awaiting: 'review', endedAt: NOW - HOUR }
  }),
  rel('old', 'o1', 'claude', 49 * HOUR),
  rel('old', 'o2', 'codex', 49 * HOUR, {
    finalState: { status: 'failed', failureReason: 'Worker exited early', endedAt: NOW - 47 * HOUR }
  })
]

const HOOK_BLOCKS = new Map<string, SessionHookBlock>([
  [
    'main',
    {
      count: 1,
      latestAt: NOW - 10 * MIN,
      inputKind: 'task-notification',
      source: { taskId: 'task_example' },
      reason: 'Example hook: the completion notice contained a blocked pattern.',
      notified: null,
      suppressed: 'no-dispatcher'
    }
  ],
  [
    'c1',
    {
      count: 1,
      latestAt: NOW - 20 * MIN,
      inputKind: 'task',
      source: { dispatchId: 'dsp_c1' },
      reason: 'Example hook: the brief mentioned a protected path.',
      notified: { to: 'Example coordinator', messageId: 'msg_example' },
      suppressed: null
    }
  ],
  [
    'c3',
    {
      count: 3,
      latestAt: NOW - 5 * MIN,
      inputKind: 'mail',
      source: { messageIds: ['msg_a', 'msg_b'], from: ['Example coordinator'] },
      reason: 'Example hook: blocked three times within two minutes.',
      notified: null,
      suppressed: 'notice-blocked'
    }
  ]
])

const ACTIONS = { openSession: () => {}, openDirectory: () => {}, copyResumeCommand: () => {} }
const MANUAL_ACTIONS = boardManualActionsFrom({})

function BoardFrame({
  initialRoot,
  initialSelected,
  initialCollapsed,
  withHookBlocks
}: {
  initialRoot?: string
  initialSelected?: string
  initialCollapsed?: string[]
  withHookBlocks?: boolean
}): React.JSX.Element {
  const roots = buildOrchestrationBoard(
    RELATIONS,
    SESSIONS,
    NOW,
    withHookBlocks ? HOOK_BLOCKS : undefined
  )
  const [rootId, setRootId] = useState(initialRoot ?? roots[0].node.id)
  const [selectedId, setSelectedId] = useState<string | null>(initialSelected ?? null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set(initialCollapsed ?? []))
  const root = roots.find((candidate) => candidate.node.id === rootId) ?? roots[0]
  const nodes = new Map<string, BoardNode>()
  walkBoardNode(root.node, (node) => nodes.set(node.id, node))
  const selected = selectedId ? (nodes.get(selectedId) ?? null) : null
  return (
    <div className="flex h-[640px] bg-worktree-sidebar">
      <RailPage>
        <RailPageHeader title="Orchestration Board" count={roots.length} />
        <RailPageBody>
          <div className="grid min-h-0 flex-1 grid-cols-[16.5rem_minmax(0,1fr)]">
            <OrchestrationBoardRootList
              roots={roots}
              selectedId={root.node.id}
              now={NOW}
              onSelect={(id) => {
                setRootId(id)
                setSelectedId(null)
                setCollapsed(new Set())
              }}
            />
            <div className="flex min-h-0 min-w-0">
              <OrchestrationBoardGraph
                root={root}
                now={NOW}
                filter={{ query: '', statuses: new Set() }}
                selectedId={selected?.id ?? null}
                collapsed={collapsed}
                fitVersion={0}
                manualActions={MANUAL_ACTIONS}
                onSelect={setSelectedId}
                onToggleCollapse={(id) =>
                  setCollapsed((current) => {
                    const next = new Set(current)
                    if (!next.delete(id)) {
                      next.add(id)
                    }
                    return next
                  })
                }
                onExpandAll={() => setCollapsed(new Set())}
              />
              {selected ? (
                <OrchestrationBoardDrawer
                  node={selected}
                  parent={selected.parentId ? (nodes.get(selected.parentId) ?? null) : null}
                  now={NOW}
                  actions={ACTIONS}
                  manualActions={MANUAL_ACTIONS}
                  onSelect={setSelectedId}
                  onClose={() => setSelectedId(null)}
                  onHookBlockCleared={() => {}}
                />
              ) : null}
            </div>
          </div>
        </RailPageBody>
      </RailPage>
    </div>
  )
}

export const graph = defineFixture({
  width: 1280,
  render: () => <BoardFrame />
})

export const waitingDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialSelected="g2" />
})

export const failedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialSelected="c3" />
})

export const manuallyCompletedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialSelected="c5" />
})

export const hookBlocked = defineFixture({
  width: 1280,
  render: () => <BoardFrame withHookBlocks />
})

export const hookBlockedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame withHookBlocks initialSelected="c3" />
})

export const foldedSubtree = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialCollapsed={['c1']} />
})

export const parentSettlement = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialRoot="release" />
})

export const orphanedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialRoot="release" initialSelected="gone-sub" />
})

export const inheritedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialRoot="release" initialSelected="signed-sub" />
})

export const closedDrawer = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialRoot="release" initialSelected="shut" />
})

export const olderRecordsOnly = defineFixture({
  width: 1280,
  render: () => <BoardFrame initialRoot="old" />
})

// Wheel-zooms the graph, then opens a node, as a person would.
export const zoomedAndOpened = defineFixture({
  width: 1280,
  render: () => <BoardFrame />,
  interact: async (frame) => {
    const graph = frame.querySelector('[data-testid="orchestration-board-graph"]')
    if (graph) {
      const rect = graph.getBoundingClientRect()
      for (let step = 0; step < 3; step++) {
        graph.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: -120,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + 160,
            bubbles: true,
            cancelable: true
          })
        )
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
    const node = frame.querySelector('button[aria-label="Frontend page"]')
    if (node instanceof HTMLButtonElement) {
      node.click()
    }
  }
})
