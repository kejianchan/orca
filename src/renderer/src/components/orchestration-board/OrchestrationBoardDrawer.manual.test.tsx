// @vitest-environment happy-dom

import { boardManualActionsFrom } from './use-orchestration-board-manual-actions'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { OrchestrationBoardDrawer } from './OrchestrationBoardDrawer'
import { buildOrchestrationBoard } from './orchestration-board-model'

const NOW = Date.UTC(2026, 11, 10, 12)
const HOUR = 3_600_000
const ACTIONS = { openSession: () => {}, openDirectory: () => {}, copyResumeCommand: () => {} }

afterEach(() => {
  cleanup()
})

function renderDrawer(
  relations: SessionRelationView[],
  setCompleted: (dispatchId: string, completed: boolean) => void
) {
  const [root] = buildOrchestrationBoard(relations, [], NOW)
  const worker = root.node.children[0]
  render(
    <OrchestrationBoardDrawer
      node={worker}
      parent={root.node}
      now={NOW}
      actions={ACTIONS}
      manualActions={boardManualActionsFrom({ setCompleted })}
      onSelect={() => {}}
      onClose={() => {}}
      onHookBlockCleared={() => {}}
    />
  )
}

const dispatch = (
  dispatchId: string,
  at: number,
  extra: Partial<SessionRelationView>
): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'main' },
  child: { agent: 'claude', sessionId: 'worker' },
  dispatchId,
  recordedAt: NOW - at,
  ...extra
})

it('marks the latest dispatch from the drawer button and an older one from its history row', () => {
  const setCompleted = vi.fn()
  renderDrawer(
    [
      dispatch('ctx_old', 3 * HOUR, { finalState: { status: 'failed', endedAt: NOW - 2 * HOUR } }),
      dispatch('ctx_new', HOUR, { live: { status: 'failed', failureReason: 'stopped' } })
    ],
    setCompleted
  )
  const history = screen.getByText('ctx_old').closest('li')
  if (!history) {
    throw new Error('missing history row')
  }
  fireEvent.click(within(history).getByRole('button', { name: 'Mark as completed' }))
  expect(setCompleted).toHaveBeenLastCalledWith('ctx_old', true)

  const buttons = screen.getAllByRole('button', { name: 'Mark as completed' })
  const drawerButton = buttons.find((button) => !button.closest('li'))
  if (!drawerButton) {
    throw new Error('missing drawer button')
  }
  fireEvent.click(drawerButton)
  expect(setCompleted).toHaveBeenLastCalledWith('ctx_new', true)
})

it('offers undo for a marked dispatch and disables marking an open one with its reason', () => {
  const setCompleted = vi.fn()
  renderDrawer(
    [
      dispatch('ctx_old', 3 * HOUR, {
        finalState: { status: 'failed', failureReason: 'stopped', endedAt: NOW - 2 * HOUR },
        manualState: {
          status: 'completed',
          markedAt: NOW - HOUR,
          source: 'board',
          previous: { status: 'failed', failureReason: 'stopped' }
        }
      }),
      dispatch('ctx_new', HOUR, { live: { status: 'dispatched' } })
    ],
    setCompleted
  )
  const history = screen.getByText('ctx_old').closest('li')
  if (!history) {
    throw new Error('missing history row')
  }
  fireEvent.click(within(history).getByRole('button', { name: 'Undo manual mark' }))
  expect(setCompleted).toHaveBeenLastCalledWith('ctx_old', false)

  const drawerButton = screen
    .getAllByRole('button', { name: /Mark as completed/ })
    .find((button) => !button.closest('li'))
  expect(drawerButton).toBeDefined()
  expect(drawerButton).toHaveProperty('disabled', true)
  expect(screen.getByText(/Still in progress/)).toBeDefined()
})
