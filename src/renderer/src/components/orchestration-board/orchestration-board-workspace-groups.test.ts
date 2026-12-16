import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { BoardWorkspaceStatusId } from '../../../../shared/session-relations/board-workspace-status'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { buildOrchestrationBoard } from './orchestration-board-model'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import {
  BOARD_UNRESOLVED_WORKSPACE,
  boardDispatcherKey,
  boardDispatchers,
  boardEntryOrigin,
  buildBoardWorkspaceGroups,
  splitBoardWorkspaceEntries
} from './orchestration-board-workspace-groups'

const NOW = Date.UTC(2026, 11, 14, 12)
const HOUR = 3_600_000
const DAY = 24 * HOUR

const rel = (
  parent: string,
  child: string,
  extra: Partial<SessionRelationView> = {}
): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'claude', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

const place = (key: string, label: string, archived = false): BoardNodeWorkspace => ({
  key,
  label,
  path: null,
  info: { key, name: label, projectName: null, path: null, comment: '', archived }
})

// A workspace the board still names but Orca no longer lists.
const removedPlace = (key: string, label: string): BoardNodeWorkspace => ({
  key,
  label,
  path: null,
  info: null
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
const orcaBot = {
  id: 'bot-orca',
  name: 'Orca',
  folderWorkspaceId: 'home',
  hostId: LOCAL_EXECUTION_HOST_ID,
  chatSessionId: 'chat'
} as Bot

describe('buildBoardWorkspaceGroups', () => {
  const relations = [
    rel('main', 'a', {
      live: { status: 'dispatched' },
      parentOrcaSessionId: 'chat',
      parentWorkspaceId: 'folder:home'
    }),
    rel('main', 'b', { live: { status: 'completed', awaiting: 'review' } }),
    rel('main', 'c', {
      recordedAt: NOW - 3 * DAY,
      finalState: { status: 'completed', endedAt: NOW - 3 * DAY }
    }),
    rel('main', 'd'),
    rel('a', 'nested', { live: { status: 'failed', failureReason: 'boom' } })
  ]
  const roots = buildOrchestrationBoard(relations, [], NOW)
  const workspaces = new Map([
    ['main', place('folder:home', 'home')],
    ['a', place('worktree:r::/w/orca', 'orca')],
    ['b', place('worktree:r::/w/orca', 'orca')],
    ['c', place('folder:old', 'old')],
    ['nested', place('folder:star', 'star')]
  ])

  it('groups workers by workspace and leaves the main session out', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
    const byKey = new Map(groups.map((group) => [group.key, group]))
    expect(byKey.has('folder:home')).toBe(false)
    expect(
      byKey
        .get('worktree:r::/w/orca')
        ?.entries.map((entry) => entry.node.id)
        .sort()
    ).toEqual(['a', 'b'])
    expect(byKey.get('worktree:r::/w/orca')).toMatchObject({
      section: 'active',
      attention: 1,
      counts: { running: 1, review: 1 }
    })
    // A worker that dispatched in turn is a worker in its own workspace; its worker goes to its own.
    expect(byKey.get('folder:star')?.entries[0]?.parent.id).toBe('a')
  })

  it('sends quiet all-settled groups to history and unplaced workers to their own group, last', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
    expect(groups.map((group) => [group.key, group.section])).toEqual([
      ['worktree:r::/w/orca', 'active'],
      ['folder:star', 'active'],
      ['folder:old', 'history'],
      [BOARD_UNRESOLVED_WORKSPACE, 'unresolved']
    ])
    expect(groups.at(-1)?.workspace).toBeNull()
  })

  it('hides workspaces Orca no longer lists, keeps archived ones and the unresolved group', () => {
    const groups = buildBoardWorkspaceGroups(
      roots,
      new Map([
        ['main', place('folder:home', 'home')],
        ['a', removedPlace('worktree:r::/w/gone', 'gone')],
        ['b', place('worktree:r::/w/orca', 'orca')],
        ['c', place('folder:old', 'old', true)],
        ['nested', removedPlace('folder:star', 'star')]
      ]),
      { now: NOW }
    )
    expect(groups.map((group) => [group.key, group.section])).toEqual([
      ['worktree:r::/w/orca', 'active'],
      ['folder:old', 'history'],
      [BOARD_UNRESOLVED_WORKSPACE, 'unresolved']
    ])
    expect(groups.find((group) => group.key === 'folder:old')?.workspace?.info?.archived).toBe(true)
  })

  it('drops workers the filter rejects, and groups left empty', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, {
      now: NOW,
      include: (entry) => entry.node.status === 'failed'
    })
    expect(groups.map((group) => group.key)).toEqual(['folder:star'])
  })

  it('folds settled workers unless one is selected', () => {
    const [orca] = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
    const settled = {
      ...orca!.entries[0]!,
      node: { ...orca!.entries[0]!.node, status: 'completed' as const }
    }
    const open = orca!.entries[1]!
    expect(
      splitBoardWorkspaceEntries([settled, open], {
        fold: true,
        keepVisible: null
      })
    ).toEqual({
      shown: [open],
      folded: [settled]
    })
    expect(
      splitBoardWorkspaceEntries([settled, open], {
        fold: true,
        keepVisible: settled.node.id
      }).folded
    ).toEqual([])
    expect(
      splitBoardWorkspaceEntries([settled], { fold: false, keepVisible: null }).folded
    ).toEqual([])
  })

  it('names the dispatcher as "<Bot> · Home", or the worker that dispatched in turn', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
    const entries = groups.flatMap((group) => group.entries)
    const fromMain = entries.find((entry) => entry.node.id === 'a')!
    const fromWorker = entries.find((entry) => entry.node.id === 'nested')!
    expect(boardEntryOrigin(fromMain, [orcaBot])).toBe('Orca · main')
    expect(boardEntryOrigin(fromWorker, [orcaBot])).toBe('a')
  })
})

describe('released workspaces', () => {
  const placed = (key: string, label: string): BoardNodeWorkspace => ({
    key,
    label,
    path: null,
    info: { key, name: label, projectName: null, path: `/w/${label}`, comment: '', archived: false }
  })
  const roots = buildOrchestrationBoard(
    [
      rel('main', 'shipped', { live: { status: 'completed' } }),
      rel('main', 'still', { live: { status: 'dispatched' } }),
      rel('main', 'idle', { live: { status: 'completed' } }),
      rel('main', 'old', {
        recordedAt: NOW - 3 * DAY,
        finalState: { status: 'completed', endedAt: NOW - 3 * DAY }
      })
    ],
    [],
    NOW
  )
  const workspaces = new Map([
    ['shipped', placed('folder:shipped', 'shipped')],
    ['still', placed('folder:still', 'still')],
    ['idle', placed('folder:idle', 'idle')],
    ['old', placed('folder:old', 'old')]
  ])
  const released = new Set(['folder:shipped', 'folder:still', 'folder:old'])
  const statusOf = (key: string): BoardWorkspaceStatusId =>
    released.has(key) ? 'released' : 'in-progress'

  it('folds a released workspace once none of its workers is open, ahead of history', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW, statusOf })
    expect(groups.map((group) => [group.key, group.section])).toEqual([
      ['folder:still', 'active'],
      ['folder:idle', 'active'],
      ['folder:shipped', 'released'],
      ['folder:old', 'released']
    ])
  })

  it('keeps the old sections when no status is known', () => {
    const groups = buildBoardWorkspaceGroups(roots, workspaces, { now: NOW })
    expect(groups.find((group) => group.key === 'folder:shipped')?.section).toBe('active')
    expect(groups.find((group) => group.key === 'folder:old')?.section).toBe('history')
  })

  it('hides a released-status workspace that Orca no longer lists instead of folding it', () => {
    const groups = buildBoardWorkspaceGroups(
      roots,
      new Map([['shipped', removedPlace('folder:shipped', 'shipped')]]),
      { now: NOW, statusOf }
    )
    expect(groups.map((group) => group.key)).toEqual([BOARD_UNRESOLVED_WORKSPACE])
    expect(groups[0]?.entries.map((entry) => entry.node.id)).not.toContain('shipped')
  })
})

describe('boardDispatchers', () => {
  it('lists bots by name, then terminal main sessions, with their worker counts', () => {
    const roots = buildOrchestrationBoard(
      [
        rel('bot-main', 'x', {
          parentOrcaSessionId: 'chat',
          parentWorkspaceId: 'folder:home'
        }),
        rel('bot-main', 'y', {
          parentOrcaSessionId: 'chat',
          parentWorkspaceId: 'folder:home'
        }),
        rel('cli-main', 'z')
      ],
      [],
      NOW
    )
    const dispatchers = boardDispatchers(roots, [orcaBot])
    expect(dispatchers.map((entry) => [entry.key, entry.workers])).toEqual([
      ['bot:bot-orca', 2],
      ['terminal', 1]
    ])
    const cli = roots.find((root) => root.node.id === 'cli-main')!
    expect(boardDispatcherKey(cli, [orcaBot])).toBe('terminal')
  })
})
