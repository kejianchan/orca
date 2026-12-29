import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../db/orchestration-db'
import '../db/contract-constants'
import '../db/messages/mailbox-routing-page'
import '../db/dispatch-row-writer'
import '../db/attempt-outcome-projection'
import { createDispatchWorkspaceReopen } from './dispatch-workspace-reopen'

// The real dispatch row notices of a worker start reach the reopen check with the placed workspace.
describe('dispatch workspace reopen on orchestration notices', () => {
  let directory: string
  let db: OrchestrationDb
  let runId: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'orca-dispatch-workspace-reopen-'))
    db = new OrchestrationDb(join(directory, 'orchestration.db'))
    runId = db.runs.createRun({
      objective: 'reopen',
      coordinatorHandle: null,
      coordinatorPaneKey: null
    }).id
  })
  afterEach(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })

  function wire(statuses: Record<string, string>) {
    const queued: (() => void)[] = []
    const writeStatus = vi.fn().mockResolvedValue(undefined)
    const reopen = createDispatchWorkspaceReopen({
      readDispatch: (id) => {
        const dispatch = db.dispatches.getDispatchContextById(id)
        return dispatch
          ? {
              active: dispatch.status === 'pending' || dispatch.status === 'dispatched',
              worktreeId: db.workerDispatches.getWorkerDispatch(id)?.worktree_id ?? null
            }
          : null
      },
      readStatus: (worktreeId) => statuses[worktreeId],
      writeStatus,
      defer: (run) => queued.push(run)
    })
    db.workerStatusListener = reopen.dispatchChanged
    const flush = (): void => {
      for (const run of queued.splice(0)) {
        run()
      }
    }
    return { writeStatus, flush }
  }

  function startWorker(worktreeId: string): string {
    const task = db.tasks.createTask({ runId, spec: 'work' })
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'terminal', handle: 'term_coordinator' },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskId: task.id,
      startOptions: {}
    })
    db.workerAuthority.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: `term_agent_${dispatch.id}`,
      paneKey: `tab_${dispatch.id}:leaf-agent`,
      processIncarnation: 'pty-live:22222222-2222-4222-8222-222222222222',
      worktreeId,
      hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
      setupState: 'succeeded',
      effects: [],
      terminalOwnership: 'created'
    })
    return dispatch.id
  }

  it('reopens the completed workspace a new worker starts in, once', () => {
    const { writeStatus, flush } = wire({ 'repo::/ws/done': 'completed' })
    startWorker('repo::/ws/done')
    flush()
    expect(writeStatus).toHaveBeenCalledTimes(1)
    expect(writeStatus).toHaveBeenCalledWith('repo::/ws/done', 'in-progress')
  })

  it('keeps an in-review workspace as it is', () => {
    const { writeStatus, flush } = wire({ 'repo::/ws/review': 'in-review' })
    startWorker('repo::/ws/review')
    flush()
    expect(writeStatus).not.toHaveBeenCalled()
  })
})
