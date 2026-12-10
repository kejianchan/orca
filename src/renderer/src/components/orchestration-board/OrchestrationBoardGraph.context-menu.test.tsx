// @vitest-environment happy-dom

import { boardManualActionsFrom } from './use-orchestration-board-manual-actions'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { OrchestrationBoardGraph } from './OrchestrationBoardGraph'
import { buildOrchestrationBoard } from './orchestration-board-model'

const NOW = Date.UTC(2026, 11, 10, 12)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderGraph(setCompleted: (dispatchId: string, completed: boolean) => void) {
  const relations: SessionRelationView[] = [
    {
      parent: { agent: 'claude', sessionId: 'main' },
      child: { agent: 'claude', sessionId: 'worker' },
      dispatchId: 'ctx_failed',
      recordedAt: NOW - 3_600_000,
      live: { status: 'failed', failureReason: 'stopped' }
    }
  ]
  const [root] = buildOrchestrationBoard(relations, [], NOW)
  render(
    <TooltipProvider>
      <OrchestrationBoardGraph
        root={root}
        now={NOW}
        filter={{ query: '', statuses: new Set() }}
        selectedId={null}
        collapsed={new Set()}
        fitVersion={0}
        manualActions={boardManualActionsFrom({ setCompleted })}
        onSelect={() => {}}
        onToggleCollapse={() => {}}
        onExpandAll={() => {}}
      />
    </TooltipProvider>
  )
}

it('marks the right-clicked worker completed without the graph grabbing the pointer', async () => {
  const setCompleted = vi.fn()
  renderGraph(setCompleted)
  const capture = vi.fn()
  const graph = screen.getByTestId('orchestration-board-graph')
  graph.setPointerCapture = capture

  // The worker card is labelled by its short session id, since Session History lists nothing here.
  fireEvent.contextMenu(screen.getByRole('button', { name: 'worker' }))
  const item = await screen.findByRole('menuitem', { name: /Mark as completed/ })
  // The menu is portaled outside the graph, but React still bubbles its pointer events to the graph.
  fireEvent.pointerDown(item, { button: 0, pointerId: 1, pointerType: 'mouse' })
  expect(capture).not.toHaveBeenCalled()
  fireEvent.pointerUp(item, { button: 0, pointerId: 1, pointerType: 'mouse' })
  fireEvent.click(item)

  expect(setCompleted).toHaveBeenCalledWith('ctx_failed', true)
})
