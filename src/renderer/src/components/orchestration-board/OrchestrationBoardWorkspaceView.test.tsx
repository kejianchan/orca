// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard } from './orchestration-board-model'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import { buildBoardWorkspaceGroups } from './orchestration-board-workspace-groups'

vi.mock('../sidebar/workspace-status/presentation/use-workspace-board-statuses', () => ({
  useWorkspaceBoardStatuses: () => [{ id: 'in-review', label: 'In review' }]
}))

const { OrchestrationBoardWorkspaceView } = await import('./OrchestrationBoardWorkspaceView')

const NOW = Date.UTC(2026, 11, 14, 12)
const HOUR = 3_600_000

afterEach(() => {
  cleanup()
})

const rel = (child: string, live: SessionRelationView['live']): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: 'main' },
  child: { agent: 'claude', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  live
})

const orca: BoardNodeWorkspace = {
  key: 'worktree:r::/w/orca',
  label: 'orca',
  path: '/w/orca',
  info: {
    key: 'worktree:r::/w/orca',
    name: 'orca',
    projectName: 'Orca repo',
    path: '/w/orca',
    statusId: 'in-review',
    comment: 'ship on friday',
    archived: false
  }
}

function renderView(onOpenInDispatch = vi.fn()) {
  const roots = buildOrchestrationBoard(
    [rel('running', { status: 'dispatched' }), rel('done', { status: 'completed' })],
    [],
    NOW
  )
  const workspaces = new Map([
    ['running', orca],
    ['done', orca]
  ])
  const [group] = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
  render(
    <OrchestrationBoardWorkspaceView
      group={group!}
      workspaces={workspaces}
      bots={[]}
      now={NOW}
      selectedId={null}
      fold
      onSelect={() => {}}
      onOpenInDispatch={onOpenInDispatch}
    />
  )
  return onOpenInDispatch
}

it('shows the workspace status and comment read-only and folds completed sessions', () => {
  renderView()
  expect(screen.getByText('In review')).toBeTruthy()
  expect(screen.getByText('ship on friday')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'running' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'done' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /1 completed/ }))
  expect(screen.getByRole('button', { name: 'done' })).toBeTruthy()
})

it('opens a session in its dispatch tree from its origin', () => {
  const onOpen = renderView()
  fireEvent.click(screen.getAllByTitle('Show in its dispatch tree')[0]!)
  expect(onOpen).toHaveBeenCalledWith('main', 'running')
})
