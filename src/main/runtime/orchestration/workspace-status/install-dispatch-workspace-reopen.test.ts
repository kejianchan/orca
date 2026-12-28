import { describe, expect, it, vi } from 'vitest'
import { installDispatchWorkspaceReopen } from './install-dispatch-workspace-reopen'

type Listener = (dispatchId: string | null, change: 'inserted' | 'written' | 'deleted') => void

function fakeRuntime(worktreeId: string) {
  const listeners = new Set<Listener>()
  const runtime = {
    getExistingOrchestrationDb: () => ({
      getDispatchContextById: () => ({ status: 'dispatched' }),
      getWorkerDispatch: () => ({ worktree_id: worktreeId })
    }),
    onDispatchRowChanged: (listener: Listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    updateManagedWorktreeMeta: vi.fn().mockResolvedValue(undefined),
    updateFolderWorkspace: vi.fn().mockResolvedValue(undefined)
  }
  const emit = (dispatchId: string): void => {
    for (const listener of listeners) {
      listener(dispatchId, 'inserted')
    }
  }
  return { runtime, emit, listeners }
}

describe('installDispatchWorkspaceReopen', () => {
  it("moves a completed worktree's Orca status back to in-progress until unsubscribed", async () => {
    const { runtime, emit, listeners } = fakeRuntime('r1::/ws/a')
    const store = {
      getWorktreeMeta: () => ({ workspaceStatus: 'completed' }),
      getFolderWorkspaces: () => []
    }
    // oxlint-disable-next-line typescript/no-explicit-any, typescript/consistent-type-assertions -- SAFETY: a structural fake of the runtime and store slices used.
    const stop = installDispatchWorkspaceReopen(runtime as any, store as any)
    emit('d1')
    await vi.waitFor(() => expect(runtime.updateManagedWorktreeMeta).toHaveBeenCalledTimes(1))
    expect(runtime.updateManagedWorktreeMeta).toHaveBeenCalledWith(
      'id:r1::/ws/a',
      { workspaceStatus: 'in-progress' },
      undefined
    )
    stop()
    expect(listeners.size).toBe(0)
  })

  it('writes a folder workspace through updateFolderWorkspace', async () => {
    const { runtime, emit } = fakeRuntime('folder:f1')
    const store = {
      getWorktreeMeta: () => undefined,
      getFolderWorkspaces: () => [{ id: 'f1', workspaceStatus: 'todo' }]
    }
    // oxlint-disable-next-line typescript/no-explicit-any, typescript/consistent-type-assertions -- SAFETY: a structural fake of the runtime and store slices used.
    installDispatchWorkspaceReopen(runtime as any, store as any)
    emit('d1')
    await vi.waitFor(() =>
      expect(runtime.updateFolderWorkspace).toHaveBeenCalledWith('f1', {
        workspaceStatus: 'in-progress'
      })
    )
    expect(runtime.updateManagedWorktreeMeta).not.toHaveBeenCalled()
  })
})
