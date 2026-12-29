import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { SessionRelationStore } from './session-relation-store'
import { listSessionRelationsWithLiveState } from './session-relation-dispatch-state'
import {
  backfillChildWorkspaces,
  readWorkerPlaces
} from './session-relation-child-workspace-backfill'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'

const PANE_LEAF = '11111111-1111-4111-8111-111111111111'

describe('worker workspace backfill', () => {
  let db: OrchestrationDb
  let dir: string
  let store: SessionRelationStore

  beforeEach(async () => {
    db = new OrchestrationDb(':memory:')
    dir = await mkdtemp(join(tmpdir(), 'relation-child-workspace-'))
    store = new SessionRelationStore(dir)
  })
  afterEach(async () => {
    db.close()
    await rm(dir, { recursive: true, force: true })
  })

  function createWorker(objective: string, worktreeId: string | null): string {
    const run = db.runs.createRun({
      objective,
      coordinatorHandle: `term_${objective}`,
      coordinatorPaneKey: `tab_${objective}:${PANE_LEAF}`
    })
    const task = db.tasks.createTask({ spec: 'work', runId: run.id })
    const started = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskId: task.id,
      startOptions: { worktree: 'current' },
      runtimeEpoch: 'runtime_1',
      mutationReceipt: {
        callerFingerprint: 'caller_1',
        requestId: `request_${objective}`,
        method: 'orchestration.workerStart',
        payloadHash: 'hash_1'
      }
    })
    const dispatchId = started.dispatch.id
    db.db
      .prepare('UPDATE worker_dispatches SET worktree_id = ? WHERE dispatch_id = ?')
      .run(worktreeId, dispatchId)
    return dispatchId
  }

  const relationFor = (dispatchId: string) => ({
    parent: { agent: 'claude', sessionId: 'main' },
    child: { agent: 'codex', sessionId: `child-${dispatchId}` },
    dispatchId,
    recordedAt: 1
  })

  it('fills the workspace worker-start placed a worker in, and keeps it once the row is gone', async () => {
    const placed = createWorker('placed', 'repo::/w/feat-login')
    const unplaced = createWorker('unplaced', null)
    await store.record(relationFor(placed))
    await store.record(relationFor(unplaced))

    const byId = new Map(
      (await listSessionRelationsWithLiveState(db, store)).relations.map((entry) => [
        entry.dispatchId,
        entry
      ])
    )
    expect(byId.get(placed)?.childWorkspaceId).toBe('repo::/w/feat-login')
    expect(byId.get(unplaced)).not.toHaveProperty('childWorkspaceId')

    db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(placed)
    db.db.prepare('DELETE FROM worker_dispatches WHERE dispatch_id = ?').run(placed)
    const kept = (await new SessionRelationStore(dir).list()).find(
      (entry) => entry.dispatchId === placed
    )
    expect(kept?.childWorkspaceId).toBe('repo::/w/feat-login')
  })

  it("places a chat worker in its own chat's workspace before the worker-start one", async () => {
    const chatWorker = createWorker('chat', 'repo::/w/orca')
    db.db
      .prepare('UPDATE dispatch_contexts SET assignee_orca_session_id = ? WHERE id = ?')
      .run('orca-chat', chatWorker)
    await store.record(relationFor(chatWorker))
    const chatWorkspace = (id: string) => (id === 'orca-chat' ? 'folder:star-login' : null)
    expect(await backfillChildWorkspaces(db, store, chatWorkspace)).toBe(1)
    expect((await store.list())[0]?.childWorkspaceId).toBe('folder:star-login')
    // Filled once: a second pass changes nothing.
    expect(await backfillChildWorkspaces(db, store, chatWorkspace)).toBe(0)
  })

  it('leaves records whose dispatch rows are retired, and does nothing without a database', async () => {
    await store.record(relationFor('ctx_retired'))
    expect(await backfillChildWorkspaces(db, store)).toBe(0)
    expect(await backfillChildWorkspaces(null, store)).toBe(0)
    expect((await store.list())[0]).not.toHaveProperty('childWorkspaceId')
  })

  it('reads a worker-start placement whose dispatch context is already gone', () => {
    const orphan = createWorker('orphan', 'repo::/w/orphan')
    db.db.prepare('PRAGMA foreign_keys = OFF').run()
    db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(orphan)
    expect(readWorkerPlaces(db, [orphan]).get(orphan)).toEqual({
      worktreeId: 'repo::/w/orphan',
      assigneeChat: null
    })
  })
})
