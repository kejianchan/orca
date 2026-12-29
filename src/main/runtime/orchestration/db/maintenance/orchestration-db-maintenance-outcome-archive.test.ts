import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SettledRunRetention from './settled-run-retention'
import { OrchestrationDb } from '../orchestration-db'
import { OrchestrationDbMaintenance } from './orchestration-db-maintenance'
import { SessionRelationStore } from '../../../../session-relations/session-relation-store'
import {
  archiveSettledDispatchOutcomes,
  listSessionRelationsWithLiveState
} from '../../../../session-relations/session-relation-dispatch-state'
import '../contract-constants'
import '../messages/mailbox-routing-page'
import '../dispatch-row-writer'
import '../attempt-outcome-projection'

const LONG_AGO = '2000-01-01 00:00:00'
const PANE_LEAF = '11111111-1111-4111-8111-111111111111'
const nobodyIsLive = {
  isLiveHandle: () => false,
  isLivePane: () => false,
  waitedMailboxes: () => []
}

describe('keeping dispatch outcomes before retention', () => {
  let db: OrchestrationDb
  let dir: string
  let store: SessionRelationStore

  beforeEach(async () => {
    db = new OrchestrationDb(':memory:')
    dir = await mkdtemp(join(tmpdir(), 'relation-outcomes-'))
    store = new SessionRelationStore(dir)
  })
  afterEach(async () => {
    db.close()
    await rm(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
    vi.doUnmock('./settled-run-retention')
  })

  function createWorker(objective: string): { runId: string; dispatchId: string } {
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
      federation: {
        environmentId: 'environment_1',
        environmentName: 'Windows',
        peerFingerprint: 'peer_1',
        protocolVersion: 1
      },
      mutationReceipt: {
        callerFingerprint: 'caller_1',
        requestId: `request_${objective}`,
        method: 'orchestration.workerStart',
        payloadHash: 'hash_1'
      }
    })
    return { runId: run.id, dispatchId: started.dispatch.id }
  }

  function settle(runId: string, status: 'completed' | 'failed', failure?: string): void {
    db.db.prepare("UPDATE tasks SET status = 'completed' WHERE run_id = ?").run(runId)
    db.db
      .prepare('UPDATE dispatch_contexts SET status = ?, last_failure = ? WHERE run_id = ?')
      .run(status, failure ?? null, runId)
    db.db
      .prepare(
        `UPDATE worker_dispatches SET state = ?
         WHERE dispatch_id IN (SELECT id FROM dispatch_contexts WHERE run_id = ?)`
      )
      .run(status === 'completed' ? 'succeeded' : 'failed', runId)
    db.db.prepare("UPDATE question_threads SET status = 'closed' WHERE run_id = ?").run(runId)
    db.db
      .prepare(
        `UPDATE federation_relay_items SET acked_at = datetime('now')
         WHERE dispatch_id IN (SELECT id FROM dispatch_contexts WHERE run_id = ?)`
      )
      .run(runId)
  }

  function ageEveryTimestamp(): void {
    const tables = db.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row.name))
    for (const table of tables) {
      for (const column of db.db.prepare(`PRAGMA table_info(${table})`).all()) {
        const name = String(column.name)
        if (name.endsWith('_at')) {
          db.db.exec(`UPDATE ${table} SET ${name} = '${LONG_AGO}' WHERE ${name} IS NOT NULL`)
        }
      }
    }
  }

  const relationFor = (dispatchId: string, child: string) => ({
    parent: { agent: 'claude', sessionId: 'main' },
    child: { agent: 'codex', sessionId: child },
    dispatchId,
    recordedAt: 1
  })

  function maintenance(beforeRetire?: () => Promise<unknown>): OrchestrationDbMaintenance {
    return new OrchestrationDbMaintenance(
      db,
      () => false,
      nobodyIsLive,
      undefined,
      undefined,
      undefined,
      beforeRetire
    )
  }

  it('keeps a finished dispatch visible after retention removes its rows, and leaves old records archived', async () => {
    const done = createWorker('done')
    const failed = createWorker('failed')
    const old = createWorker('old')
    await store.record(relationFor(done.dispatchId, 'child-done'))
    await store.record(relationFor(failed.dispatchId, 'child-failed'))
    // A record from before final states: its dispatch rows are already gone, and nothing was kept.
    await store.record(relationFor('dsp_gone', 'child-old'))
    settle(done.runId, 'completed')
    settle(failed.runId, 'failed', 'worker crashed')
    settle(old.runId, 'completed')
    ageEveryTimestamp()

    const ran = await maintenance(() => archiveSettledDispatchOutcomes(db, store))['prune'](null)
    expect(ran).toBe(true)

    // Retention really removed the dispatch rows.
    for (const id of [done.dispatchId, failed.dispatchId]) {
      expect(db.db.prepare('SELECT 1 FROM dispatch_contexts WHERE id = ?').get(id)).toBeUndefined()
    }
    const { relations } = await listSessionRelationsWithLiveState(db, store)
    const byChild = new Map(relations.map((entry) => [entry.child.sessionId, entry]))
    expect(byChild.get('child-done')?.live).toBeUndefined()
    expect(byChild.get('child-done')?.finalState?.status).toBe('completed')
    expect(byChild.get('child-failed')?.finalState).toMatchObject({
      status: 'failed',
      failureReason: 'worker crashed'
    })
    expect(byChild.get('child-old')?.finalState).toBeUndefined()
    expect(byChild.get('child-old')?.live).toBeUndefined()
  })

  it('shows a running dispatch live, with the question its worker is waiting on', async () => {
    const worker = createWorker('live')
    await store.record(relationFor(worker.dispatchId, 'child-live'))
    db.db
      .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
      .run(worker.dispatchId)
    db.questions.createQuestion({
      runId: worker.runId,
      dispatchId: worker.dispatchId,
      askerHandle: 'worker',
      question: 'Which year?'
    })

    const [entry] = (await listSessionRelationsWithLiveState(db, store)).relations
    expect(entry.live).toMatchObject({ status: 'dispatched', pendingQuestion: 'Which year?' })

    db.db
      .prepare("UPDATE question_threads SET status = 'answered' WHERE dispatch_id = ?")
      .run(worker.dispatchId)
    const [answered] = (await listSessionRelationsWithLiveState(db, store)).relations
    expect(answered.live?.pendingQuestion).toBeUndefined()
  })

  it('backfills follow-up dispatches to a recorded worker chat and keeps what each waits on', async () => {
    const first = createWorker('first')
    const followUp = createWorker('followup')
    const otherCoordinator = createWorker('other-coordinator')
    const otherWorker = createWorker('other-worker')
    const link = (dispatchId: string, assignee: string, creator: string) =>
      db.db
        .prepare(
          `UPDATE dispatch_contexts
           SET assignee_orca_session_id = ?, creator_orca_session_id = ?, created_at = ?
           WHERE id = ?`
        )
        .run(assignee, creator, '2026-12-10 03:47:15', dispatchId)
    link(first.dispatchId, 'worker-chat', 'coordinator-chat')
    link(followUp.dispatchId, 'worker-chat', 'coordinator-chat')
    link(otherCoordinator.dispatchId, 'worker-chat', 'someone-else')
    link(otherWorker.dispatchId, 'another-chat', 'coordinator-chat')
    // Only the first dispatch was recorded, as records kept once per pair did.
    await store.record(relationFor(first.dispatchId, 'child-chat'))
    settle(first.runId, 'completed')
    db.db
      .prepare('UPDATE tasks SET result = ? WHERE run_id = ?')
      .run(JSON.stringify({ outcome: 'succeeded', awaiting: 'review' }), first.runId)
    db.db
      .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
      .run(followUp.dispatchId)

    const { relations } = await listSessionRelationsWithLiveState(db, store)
    expect(relations.map((entry) => entry.dispatchId)).toEqual([
      first.dispatchId,
      followUp.dispatchId
    ])
    expect(relations[0].live).toMatchObject({ status: 'completed', awaiting: 'review' })
    expect(relations[1]).toMatchObject({
      parent: { sessionId: 'main' },
      child: { sessionId: 'child-chat' },
      recordedAt: Date.parse('2026-12-10T03:47:15Z'),
      live: { status: 'dispatched' }
    })
    expect(relations[1].live).not.toHaveProperty('awaiting')

    // A second read adds nothing new.
    expect((await listSessionRelationsWithLiveState(db, store)).relations).toHaveLength(2)

    expect(await archiveSettledDispatchOutcomes(db, store)).toBe(1)
    const kept = await store.list()
    expect(kept[0].finalState).toMatchObject({ status: 'completed', awaiting: 'review' })
    expect(kept[1]).not.toHaveProperty('finalState')
  })

  it('does not archive a dispatch that is still open', async () => {
    const worker = createWorker('open')
    await store.record(relationFor(worker.dispatchId, 'child-open'))
    expect(await archiveSettledDispatchOutcomes(db, store)).toBe(0)
    expect((await store.list())[0]).not.toHaveProperty('finalState')
  })

  it('still completes the prune when keeping outcomes fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const beforeRetire = vi.fn().mockRejectedValue(new Error('disk full'))
    expect(await maintenance(beforeRetire)['prune'](null)).toBe(true)
    expect(beforeRetire).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('keeping dispatch outcomes'),
      expect.any(Error)
    )
  })

  it('keeps outcomes even when retention itself fails', async () => {
    vi.resetModules()
    vi.doMock('./settled-run-retention', async (importOriginal) => ({
      ...(await importOriginal<typeof SettledRunRetention>()),
      listRetiredRunCandidates: () => {
        throw new Error('retention broke')
      }
    }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { OrchestrationDbMaintenance: Maintenance } =
      await import('./orchestration-db-maintenance')
    const worker = createWorker('keep')
    await store.record(relationFor(worker.dispatchId, 'child-keep'))
    settle(worker.runId, 'completed')
    const instance = new Maintenance(
      db,
      () => false,
      nobodyIsLive,
      undefined,
      undefined,
      undefined,
      () => archiveSettledDispatchOutcomes(db, store)
    )
    expect(await instance['prune'](null)).toBe(true)
    expect((await store.list())[0].finalState?.status).toBe('completed')
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('settled Run retention failed'),
      expect.any(Error)
    )
  })
})
