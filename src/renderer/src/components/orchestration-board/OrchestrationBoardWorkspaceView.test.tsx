// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { BoardWorkspaceStatusMap } from '../../../../shared/session-relations/board-workspace-status'
import { buildOrchestrationBoard } from './orchestration-board-model'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import { buildBoardWorkspaceGroups } from './orchestration-board-workspace-groups'

import { OrchestrationBoardWorkspaceView } from './OrchestrationBoardWorkspaceView'
import { BoardWorkspaceStatusProvider } from './orchestration-board-workspace-status'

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
    comment: 'ship on friday',
    archived: false
  }
}

function renderView(onOpenInDispatch = vi.fn(), statuses: BoardWorkspaceStatusMap = {}) {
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
    <BoardWorkspaceStatusProvider recorded={statuses} refresh={() => {}}>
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
    </BoardWorkspaceStatusProvider>
  )
  return onOpenInDispatch
}

it('shows the board workspace status (default in progress), the comment, and folds completed sessions', () => {
  renderView()
  expect(screen.getByRole('button', { name: /^In progress/ }).getAttribute('aria-haspopup')).toBe(
    'menu'
  )
  expect(screen.queryByText('In review')).toBeNull()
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

it('shows the recorded board status and saves a picked one through the board channel', async () => {
  const setSessionRelationManualState = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal(
    'window',
    Object.assign(window, { api: { aiVault: { setSessionRelationManualState } } })
  )
  renderView(vi.fn(), {
    'r::/w/orca': { status: 'awaiting-acceptance', updatedAt: NOW, source: 'board' }
  })
  const badge = screen.getByRole('button', { name: /Awaiting acceptance/ })
  fireEvent.pointerDown(badge, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /Ready to release/ }))
  expect(setSessionRelationManualState).toHaveBeenCalledWith({
    workspaceId: 'r::/w/orca',
    boardStatus: 'pending-release'
  })
  expect(await screen.findByRole('button', { name: /Ready to release/ })).toBeTruthy()
})
