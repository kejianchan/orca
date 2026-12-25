import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { openDispatchSession, openFolderWorkspace } from './plugin-view-host-actions'
import type * as RuntimeRpcCall from '@/runtime/rpc/calls/runtime-rpc-call'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => {
  const actual = await original<typeof RuntimeRpcCall>()
  rpc.mockImplementation(actual.callRuntimeRpc)
  return { ...actual, callRuntimeRpc: rpc }
})

const REPO = 'repo-1'
const WORKTREE_A = `${REPO}::/work/a`
const WORKTREE_B = `${REPO}::/work/b`
const FOLDER = 'folder-f'

function seedVisitedWorktrees(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'terminal',
    worktreesByRepo: {
      [REPO]: [
        makeWorktree({ id: WORKTREE_A, repoId: REPO, path: '/work/a' }),
        makeWorktree({ id: WORKTREE_B, repoId: REPO, path: '/work/b' })
      ]
    },
    folderWorkspaces: [makeFolderWorkspace({ id: FOLDER, folderPath: '/work/f' })]
  })
  for (const worktreeId of [WORKTREE_A, WORKTREE_B]) {
    useAppStore.getState().setActiveWorktree(worktreeId)
    useAppStore.getState().recordWorktreeVisit(worktreeId)
  }
}

function openFolder() {
  return openFolderWorkspace({
    kind: 'open-folder-workspace',
    requestId: 'request-1',
    folderWorkspaceId: FOLDER
  })
}

describe('openFolderWorkspace', () => {
  beforeEach(seedVisitedWorktrees)
  afterEach(() => publishBots([]))

  it('records the folder in back/forward history so Back returns to the previous workspace', () => {
    expect(openFolder()).toEqual({ requestId: 'request-1', ok: true })

    const opened = useAppStore.getState()
    expect(opened.activeWorktreeId).toBe(folderWorkspaceKey(FOLDER))
    expect(opened.worktreeNavHistory.at(-1)).toBe(folderWorkspaceKey(FOLDER))

    opened.goBackWorktree()

    const back = useAppStore.getState()
    expect(back.activeWorktreeId).toBe(WORKTREE_B)
    expect(back.worktreeNavHistory[back.worktreeNavHistoryIndex]).toBe(WORKTREE_B)
  })

  it('fails the call when the folder path is blocked', async () => {
    vi.stubGlobal('window', {
      api: {
        folderWorkspaces: {
          getPathStatus: async () => ({ path: '/work/f', exists: false, reason: 'missing' })
        }
      }
    })
    try {
      await useAppStore
        .getState()
        .fetchFolderWorkspacePathStatus(
          { scope: 'folder-workspace', folderWorkspaceId: FOLDER },
          { runtimeEnvironmentId: null }
        )

      expect(openFolder()).toMatchObject({
        requestId: 'request-1',
        ok: false,
        code: 'action_failed'
      })
      expect(useAppStore.getState().activeWorktreeId).toBe(WORKTREE_B)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("opens a bot's empty Home as the bot's page, without seeding a terminal", () => {
    publishBots([makeTestBot({ folderWorkspaceId: FOLDER })])

    expect(openFolder()).toEqual({ requestId: 'request-1', ok: true })

    const opened = useAppStore.getState()
    expect(opened.activeWorktreeId).toBe(folderWorkspaceKey(FOLDER))
    expect(opened.unifiedTabsByWorktree[folderWorkspaceKey(FOLDER)] ?? []).toHaveLength(0)
  })
})

describe('openDispatchSession', () => {
  beforeEach(seedVisitedWorktrees)

  const open = () =>
    openDispatchSession({
      kind: 'open-orchestration-worker',
      requestId: 'request-1',
      dispatchId: 'ctx_1'
    })
  const nothing = { requestId: 'request-1', ok: true, opened: false }
  const inTerminal = { location: { kind: 'terminal', handle: 'term_1' } }

  it('tells an open replaced by a view change from a session nothing was found for', async () => {
    rpc.mockImplementation(async () => ({ location: null }))
    await expect(open()).resolves.toEqual(nothing)

    rpc.mockImplementation(async () => {
      useAppStore.getState().setActiveView('settings')
      return { location: null }
    })
    await expect(open()).resolves.toEqual({ ...nothing, superseded: true })
  })

  it('does not report a replaced or failed terminal focus as a missing session', async () => {
    rpc.mockImplementation(async (_target, method) =>
      method === 'terminal.focus' ? { focus: { navigated: false, superseded: true } } : inTerminal
    )
    await expect(open()).resolves.toEqual({ ...nothing, superseded: true })

    rpc.mockImplementation(async (_target, method) => {
      if (method === 'terminal.focus') {
        throw new Error('socket closed')
      }
      return inTerminal
    })
    await expect(open()).resolves.toMatchObject({ ok: false, code: 'action_failed' })
  })
})
