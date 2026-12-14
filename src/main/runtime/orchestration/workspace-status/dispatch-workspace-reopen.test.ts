import { describe, expect, it, vi } from 'vitest'
import {
  createDispatchWorkspaceReopen,
  workspaceStatusAfterDispatch,
  type DispatchWorkspaceRow
} from './dispatch-workspace-reopen'
import {
  boardWorkspaceStatusAfterDispatch,
  isBoardWorkspaceStatusId,
  type BoardWorkspaceStatusId
} from '../../../../shared/session-relations/board-workspace-status'

describe('workspaceStatusAfterDispatch', () => {
  it('reopens completed and todo only', () => {
    expect(workspaceStatusAfterDispatch('completed')).toBe('in-progress')
    expect(workspaceStatusAfterDispatch('todo')).toBe('in-progress')
    expect(workspaceStatusAfterDispatch('in-review')).toBeNull()
    expect(workspaceStatusAfterDispatch('in-progress')).toBeNull()
    expect(workspaceStatusAfterDispatch('blocked-on-qa')).toBeNull()
    expect(workspaceStatusAfterDispatch(undefined)).toBeNull()
    expect(workspaceStatusAfterDispatch('')).toBeNull()
  })
})

function setup(statuses: Record<string, string | undefined>) {
  const rows = new Map<string, DispatchWorkspaceRow>()
  const queued: (() => void)[] = []
  const writeStatus = vi.fn().mockResolvedValue(undefined)
  const reopen = createDispatchWorkspaceReopen({
    readDispatch: (id) => rows.get(id) ?? null,
    readStatus: (worktreeId) => statuses[worktreeId],
    writeStatus,
    defer: (run) => queued.push(run)
  })
  const flush = (): void => {
    for (const run of queued.splice(0)) {
      run()
    }
  }
  return { rows, reopen, writeStatus, flush }
}

describe('createDispatchWorkspaceReopen', () => {
  it('reopens a completed workspace once the new dispatch has a workspace', () => {
    const { rows, reopen, writeStatus, flush } = setup({ 'r1::/ws/a': 'completed' })
    rows.set('d1', { active: true, worktreeId: null })
    reopen.dispatchChanged('d1', 'inserted')
    flush()
    expect(writeStatus).not.toHaveBeenCalled()

    rows.set('d1', { active: true, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('d1', 'written')
    flush()
    expect(writeStatus).toHaveBeenCalledWith('r1::/ws/a', 'in-progress')

    // Later writes to the same dispatch never write again.
    reopen.dispatchChanged('d1', 'written')
    flush()
    expect(writeStatus).toHaveBeenCalledTimes(1)
  })

  it('reopens a todo folder workspace placed in the same write as the insert', () => {
    const { rows, reopen, writeStatus, flush } = setup({ 'folder:f1': 'todo' })
    rows.set('d1', { active: true, worktreeId: 'folder:f1' })
    reopen.dispatchChanged('d1', 'inserted')
    reopen.dispatchChanged('d1', 'written')
    flush()
    expect(writeStatus).toHaveBeenCalledTimes(1)
    expect(writeStatus).toHaveBeenCalledWith('folder:f1', 'in-progress')
  })

  it('leaves in-review, in-progress, custom and unknown workspaces alone', () => {
    const { rows, reopen, writeStatus, flush } = setup({
      'r1::/review': 'in-review',
      'r1::/doing': 'in-progress',
      'r1::/custom': 'waiting-qa'
    })
    for (const [id, worktreeId] of [
      ['d1', 'r1::/review'],
      ['d2', 'r1::/doing'],
      ['d3', 'r1::/custom'],
      ['d4', 'r1::/unknown']
    ] as const) {
      rows.set(id, { active: true, worktreeId })
      reopen.dispatchChanged(id, 'inserted')
    }
    flush()
    expect(writeStatus).not.toHaveBeenCalled()
  })

  it('ignores dispatches it did not see inserted', () => {
    const { rows, reopen, writeStatus, flush } = setup({ 'r1::/ws/a': 'completed' })
    rows.set('old', { active: true, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('old', 'written')
    reopen.dispatchChanged(null, 'written')
    flush()
    expect(writeStatus).not.toHaveBeenCalled()
  })

  it('drops a start that failed, rolled back or was deleted before placement', () => {
    const { rows, reopen, writeStatus, flush } = setup({ 'r1::/ws/a': 'completed' })
    rows.set('failed', { active: false, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('failed', 'inserted')
    reopen.dispatchChanged('rolledBack', 'inserted')
    reopen.dispatchChanged('deleted', 'inserted')
    reopen.dispatchChanged('deleted', 'deleted')
    flush()
    rows.set('rolledBack', { active: true, worktreeId: 'r1::/ws/a' })
    rows.set('deleted', { active: true, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('rolledBack', 'written')
    reopen.dispatchChanged('deleted', 'written')
    flush()
    expect(writeStatus).not.toHaveBeenCalled()
  })

  it('checks once per batch of notices from one write', () => {
    const { rows, reopen, flush } = setup({})
    const readDispatch = vi.fn(() => ({ active: true, worktreeId: null }))
    rows.get = readDispatch
    reopen.dispatchChanged('d1', 'inserted')
    reopen.dispatchChanged('d1', 'written')
    reopen.dispatchChanged('d1', 'written')
    flush()
    expect(readDispatch).toHaveBeenCalledTimes(1)
  })

  it('survives a failed write', async () => {
    const { rows, reopen, writeStatus, flush } = setup({ 'r1::/ws/a': 'completed' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeStatus.mockRejectedValueOnce(new Error('selector_ambiguous'))
    rows.set('d1', { active: true, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('d1', 'inserted')
    flush()
    await Promise.resolve()
    await Promise.resolve()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('createDispatchWorkspaceReopen with the board status rule', () => {
  function boardSetup(statuses: Record<string, BoardWorkspaceStatusId | undefined>) {
    const rows = new Map<string, DispatchWorkspaceRow>()
    const queued: (() => void)[] = []
    const writeStatus = vi.fn().mockResolvedValue(true)
    const reopen = createDispatchWorkspaceReopen({
      readDispatch: (id) => rows.get(id) ?? null,
      // The board's store reads asynchronously.
      readStatus: async (worktreeId) => statuses[worktreeId] ?? null,
      writeStatus,
      statusAfterDispatch: (current) =>
        boardWorkspaceStatusAfterDispatch(isBoardWorkspaceStatusId(current) ? current : null),
      defer: (run) => queued.push(run)
    })
    const flush = async (): Promise<void> => {
      for (const run of queued.splice(0)) {
        run()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return { rows, reopen, writeStatus, flush }
  }

  it.each(['awaiting-acceptance', 'released'] as const)(
    'moves %s back to in progress',
    async (current) => {
      const { rows, reopen, writeStatus, flush } = boardSetup({ 'r1::/ws/a': current })
      rows.set('d1', { active: true, worktreeId: 'r1::/ws/a' })
      reopen.dispatchChanged('d1', 'inserted')
      await flush()
      expect(writeStatus).toHaveBeenCalledWith('r1::/ws/a', 'in-progress')
    }
  )

  it.each(['pending-release', 'in-progress', undefined] as const)(
    'leaves %s alone',
    async (current) => {
      const { rows, reopen, writeStatus, flush } = boardSetup({ 'r1::/ws/a': current })
      rows.set('d1', { active: true, worktreeId: 'r1::/ws/a' })
      reopen.dispatchChanged('d1', 'inserted')
      await flush()
      expect(writeStatus).not.toHaveBeenCalled()
    }
  )

  it('never touches a workspace whose dispatch existed before (no insert seen)', async () => {
    const { rows, reopen, writeStatus, flush } = boardSetup({ 'r1::/ws/a': 'released' })
    rows.set('d1', { active: true, worktreeId: 'r1::/ws/a' })
    reopen.dispatchChanged('d1', 'written')
    await flush()
    expect(writeStatus).not.toHaveBeenCalled()
  })
})
