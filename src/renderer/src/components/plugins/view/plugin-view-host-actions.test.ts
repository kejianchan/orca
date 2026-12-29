import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { openDispatchSession } from './plugin-view-host-actions'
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

function seedVisitedWorktrees(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    activeView: 'terminal',
    worktreesByRepo: {
      [REPO]: [
        makeWorktree({ id: WORKTREE_A, repoId: REPO, path: '/work/a' }),
        makeWorktree({ id: WORKTREE_B, repoId: REPO, path: '/work/b' })
      ]
    }
  })
  for (const worktreeId of [WORKTREE_A, WORKTREE_B]) {
    useAppStore.getState().setActiveWorktree(worktreeId)
    useAppStore.getState().recordWorktreeVisit(worktreeId)
  }
}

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
