import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { SessionRelationStore } from './session-relation-store'
import { listSessionRelationsWithLiveState } from './session-relation-dispatch-state'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'

const PANE_LEAF = '11111111-1111-4111-8111-111111111111'

// What the Orchestration Board reads from live dispatch rows: the question to answer, who started the dispatch,
// and the reason worker-stop leaves.
describe('board facts from live dispatch rows', () => {
  let db: OrchestrationDb
  let dir: string
  let store: SessionRelationStore

  beforeEach(async () => {
    db = new OrchestrationDb(':memory:')
    dir = await mkdtemp(join(tmpdir(), 'relation-board-'))
    store = new SessionRelationStore(dir)
  })
  afterEach(async () => {
    db.close()
    await rm(dir, { recursive: true, force: true })
  })

  function createWorker(objective: string): { runId: string; dispatchId: string } {
    const run = db.createRun({
      objective,
      coordinatorHandle: `term_${objective}`,
      coordinatorPaneKey: `tab_${objective}:${PANE_LEAF}`
    })
    const task = db.createTask({ spec: 'work', runId: run.id })
    const started = db.createStartingWorkerDispatch({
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

  const relationFor = (dispatchId: string) => ({
    parent: { agent: 'claude', sessionId: 'main' },
    child: { agent: 'codex', sessionId: `child-${dispatchId}` },
    dispatchId,
    recordedAt: 1
  })

  it('names the pending question by its message id and the main session that started it', async () => {
    const worker = createWorker('ask')
    await store.record(relationFor(worker.dispatchId))
    db.db
      .prepare(
        `UPDATE dispatch_contexts SET status = 'dispatched', creator_orca_session_id = ?,
           creator_pane_key = NULL WHERE id = ?`
      )
      .run('coordinator-chat', worker.dispatchId)
    const { message } = db.createQuestion({
      runId: worker.runId,
      dispatchId: worker.dispatchId,
      askerHandle: 'worker',
      question: 'Which year?'
    })

    const [entry] = (await listSessionRelationsWithLiveState(db, store)).relations
    expect(entry.live).toMatchObject({
      status: 'dispatched',
      pendingQuestion: 'Which year?',
      pendingQuestionId: message.id,
      coordinator: { orcaSessionId: 'coordinator-chat', paneKey: null }
    })
  })

  it('names a terminal main session by its pane, and nobody when the row names none', async () => {
    const terminal = createWorker('terminal')
    const anonymous = createWorker('anonymous')
    await store.record(relationFor(terminal.dispatchId))
    await store.record(relationFor(anonymous.dispatchId))
    const pane = `tab_main:${PANE_LEAF}`
    db.db
      .prepare(
        'UPDATE dispatch_contexts SET creator_orca_session_id = NULL, creator_pane_key = ? WHERE id = ?'
      )
      .run(pane, terminal.dispatchId)
    db.db
      .prepare(
        'UPDATE dispatch_contexts SET creator_orca_session_id = NULL, creator_pane_key = NULL WHERE id = ?'
      )
      .run(anonymous.dispatchId)

    const byId = new Map(
      (await listSessionRelationsWithLiveState(db, store)).relations.map((entry) => [
        entry.dispatchId,
        entry
      ])
    )
    expect(byId.get(terminal.dispatchId)?.live?.coordinator).toEqual({
      orcaSessionId: null,
      paneKey: pane
    })
    expect(byId.get(anonymous.dispatchId)?.live).not.toHaveProperty('coordinator')
    expect(byId.get(anonymous.dispatchId)?.live).not.toHaveProperty('pendingQuestionId')
  })

  it('reads a worker-stop as a failure whose reason is "stopped"', async () => {
    const worker = createWorker('stop')
    await store.record(relationFor(worker.dispatchId))
    db.db
      .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
      .run(worker.dispatchId)
    db.db
      .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
      .run(worker.dispatchId)
    expect(db.beginWorkerStop(worker.dispatchId, 'runtime_1').disposition).toBe('stopping')
    expect(db.settleWorkerStop(worker.dispatchId).state).toBe('stopped')

    const [entry] = (await listSessionRelationsWithLiveState(db, store)).relations
    expect(entry.live).toMatchObject({ status: 'failed', failureReason: 'stopped' })
  })

  it('backfills the coordinator chat and its workspace once, and leaves a terminal coordinator alone', async () => {
    const chat = createWorker('chat')
    const terminal = createWorker('terminal-coordinator')
    await store.record(relationFor(chat.dispatchId))
    await store.record(relationFor(terminal.dispatchId))
    db.db
      .prepare(
        'UPDATE dispatch_contexts SET creator_orca_session_id = ?, creator_pane_key = NULL WHERE id = ?'
      )
      .run('orca-chat', chat.dispatchId)
    db.db
      .prepare('UPDATE dispatch_contexts SET creator_orca_session_id = NULL WHERE id = ?')
      .run(terminal.dispatchId)
    const workspaceOf = (id: string) => (id === 'orca-chat' ? 'folder:bot-home' : null)

    const byId = new Map(
      (await listSessionRelationsWithLiveState(db, store, workspaceOf)).relations.map((entry) => [
        entry.dispatchId,
        entry
      ])
    )
    expect(byId.get(chat.dispatchId)).toMatchObject({
      parentOrcaSessionId: 'orca-chat',
      parentWorkspaceId: 'folder:bot-home'
    })
    expect(byId.get(terminal.dispatchId)).not.toHaveProperty('parentOrcaSessionId')

    // Kept once the dispatch row is gone.
    db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(chat.dispatchId)
    const kept = (await new SessionRelationStore(dir).list()).find(
      (entry) => entry.dispatchId === chat.dispatchId
    )
    expect(kept).toMatchObject({
      parentOrcaSessionId: 'orca-chat',
      parentWorkspaceId: 'folder:bot-home'
    })
  })
})
