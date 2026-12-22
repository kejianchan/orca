import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BoardWorkspaceStatusStore } from '../../../session-relations/board-workspace-status-store'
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

const yieldOnce = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('installDispatchWorkspaceReopen', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'install-dispatch-reopen-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it("moves the board's released status back to in progress and keeps Orca's own rule", async () => {
    const board = new BoardWorkspaceStatusStore(dir)
    await board.set('r1::/ws/a', 'released', 'board', 1)
    const { runtime, emit } = fakeRuntime('r1::/ws/a')
    const store = {
      getWorktreeMeta: () => ({ workspaceStatus: 'completed' }),
      getFolderWorkspaces: () => []
    }
    // oxlint-disable-next-line typescript/no-explicit-any, typescript/consistent-type-assertions -- SAFETY: a structural fake of the runtime and store slices used.
    installDispatchWorkspaceReopen(runtime as any, store as any, board)
    emit('d1')
    await vi.waitFor(async () => {
      expect((await board.get('r1::/ws/a'))?.status).toBe('in-progress')
      expect(runtime.updateManagedWorktreeMeta).toHaveBeenCalledTimes(1)
    })
    expect((await board.get('r1::/ws/a'))?.source).toBe('dispatch')
    expect(runtime.updateManagedWorktreeMeta).toHaveBeenCalledWith(
      'id:r1::/ws/a',
      { workspaceStatus: 'in-progress' },
      undefined
    )
  })

  it('leaves a pending-release workspace alone on the board', async () => {
    const board = new BoardWorkspaceStatusStore(dir)
    await board.set('r1::/ws/a', 'pending-release', 'board', 1)
    const { runtime, emit, listeners } = fakeRuntime('r1::/ws/a')
    const store = { getWorktreeMeta: () => undefined, getFolderWorkspaces: () => [] }
    // oxlint-disable-next-line typescript/no-explicit-any, typescript/consistent-type-assertions -- SAFETY: a structural fake of the runtime and store slices used.
    const stop = installDispatchWorkspaceReopen(runtime as any, store as any, board)
    const read = vi.spyOn(board, 'get')
    emit('d1')
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    await read.mock.results[0]?.value
    await yieldOnce()
    expect(await board.get('r1::/ws/a')).toEqual({
      status: 'pending-release',
      updatedAt: 1,
      source: 'board'
    })
    stop()
    expect(listeners.size).toBe(0)
  })
})
