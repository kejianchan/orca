import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { DispatchContextRow } from '../../../../orchestration/db/orchestration-records'
import { SessionRelationStore } from '../../../../../session-relations/session-relation-store'
import type * as RelationStoreModule from '../../../../../session-relations/session-relation-store'
import { getDispatchAcceptance } from '../../../../orchestration/db/dispatch-acceptance/dispatch-acceptance-store'

const storeDir = mkdtempSync(join(tmpdir(), 'accept-method-'))
let relationStore = new SessionRelationStore(storeDir)

vi.mock('../../../../../session-relations/session-relation-store', async (importOriginal) => {
  const actual: typeof RelationStoreModule = await importOriginal()
  return { ...actual, getSessionRelationStore: () => relationStore }
})

const WORKER = 'term_worker'
const WORKER_PANE = 'tab_worker:11111111-1111-4111-8111-111111111111'

describe('orchestration.accept', () => {
  const harness = createOrchestrationRpcHarness()
  afterEach(() => {
    harness.cleanup()
    relationStore = new SessionRelationStore(mkdtempSync(join(storeDir, 'case-')))
  })
  afterAll(() => rmSync(storeDir, { recursive: true, force: true }))

  function createWorkerDispatch(db: OrchestrationDb, taskId: string): DispatchContextRow {
    const { dispatch } = db.workerStarts.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: Number.MAX_SAFE_INTEGER,
      taskId,
      startOptions: {}
    })
    db.workerAuthority.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: WORKER,
      paneKey: WORKER_PANE,
      processIncarnation: `runtime_test:${WORKER}:1`,
      worktreeId: 'repo::worktree',
      setupState: 'not_applicable',
      effects: []
    })
    db.workerDispatches.markWorkerDispatchReady(dispatch.id)
    return dispatch
  }

  /**
   * A worker that reported, after asking a question nobody answered (`asked`, the default), or without asking one.
   * An unanswered question makes the report wait on a reply, whatever the worker declared.
   */
  async function finishedWithQuestion(
    awaiting: 'review' | 'reply' | null,
    asked = true,
    outcome: 'succeeded' | 'failed' = 'succeeded'
  ) {
    const { db, runtime, ctx, activeRunId } = harness.setup()
    if (!activeRunId) {
      throw new Error('the harness starts a Run')
    }
    vi.spyOn(runtime.parts.mail, 'notifyMessageArrived').mockImplementation(() => {})
    vi.mocked(runtime.parts.records.getTerminalPaneKey).mockImplementation((handle) =>
      handle === WORKER ? WORKER_PANE : handle === 'term_coord' ? harness.coordinatorPaneKey : null
    )
    const task = db.tasks.createTask({ spec: 'investigate' })
    // Only a dispatch with a worker of its own can be continued by a late answer.
    const dispatch = createWorkerDispatch(db, task.id)
    const question = asked
      ? db.questions.createQuestion({
          runId: activeRunId,
          dispatchId: dispatch.id,
          askerHandle: WORKER,
          question: 'Commit it?'
        }).message
      : undefined
    await harness.call(
      'orchestration.send',
      {
        from: WORKER,
        subject: 'done',
        type: 'worker_done',
        payload: JSON.stringify({
          taskId: task.id,
          dispatchId: dispatch.id,
          outcome,
          ...(awaiting ? { awaiting } : {})
        })
      },
      ctx
    )
    return { db, ctx, dispatch, question }
  }

  it("takes the coordinator's late answer to a cleanly finished worker, accepting nothing", async () => {
    const { db, ctx, dispatch, question } = await finishedWithQuestion('review')
    if (!question) {
      throw new Error('the worker asked a question')
    }
    expect(db.questions.getQuestion(question.id)?.status).toBe('closed')
    await harness.call(
      'orchestration.reply',
      { id: question.id, body: 'Yes', from: 'term_coord' },
      ctx
    )
    expect(db.questions.getQuestion(question.id)).toMatchObject({
      status: 'answered',
      answer_body: 'Yes'
    })
    expect(getDispatchAcceptance(db, dispatch.id)).toBeUndefined()
  })

  it('still refuses a reply to the closed question of a worker that reported failure', async () => {
    const { db, ctx, dispatch, question } = await finishedWithQuestion(null, true, 'failed')
    if (!question) {
      throw new Error('the worker asked a question')
    }
    const messagesBefore = db.db.prepare('SELECT COUNT(*) AS n FROM messages').get()
    await expect(
      harness.call('orchestration.reply', { id: question.id, body: 'Yes', from: 'term_coord' }, ctx)
    ).rejects.toMatchObject({
      code: 'dispatch_inactive',
      message: expect.stringContaining(
        `Question ${question.id} was closed when Dispatch ${dispatch.id} finished`
      ),
      data: { effectsApplied: false, dispatchId: dispatch.id }
    })
    await expect(
      harness.call('orchestration.reply', { id: question.id, body: 'Yes', from: 'term_coord' }, ctx)
    ).rejects.toThrow(`orca orchestration send --to dispatch:${dispatch.id}`)
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual(messagesBefore)
  })

  it('records the acceptance once, keeps it on a repeat, and the undo removes it', async () => {
    // The report said review, but its question is still unanswered: it is recorded as answered.
    const { db, ctx, dispatch, question } = await finishedWithQuestion('review')
    if (!question) {
      throw new Error('the worker asked a question')
    }
    const first = await harness.call(
      'orchestration.accept',
      { dispatch: dispatch.id, note: 'Looks right', from: 'term_coord' },
      ctx
    )
    expect(first).toMatchObject({
      dispatchId: dispatch.id,
      undone: false,
      duplicate: false,
      acceptance: { kind: 'answered', awaiting: 'reply', note: 'Looks right', source: 'cli' }
    })
    expect(getDispatchAcceptance(db, dispatch.id)).toMatchObject({ kind: 'answered' })

    const again = await harness.call(
      'orchestration.accept',
      { dispatch: dispatch.id, from: 'term_coord' },
      ctx
    )
    expect(again).toMatchObject({ duplicate: true, acceptance: { note: 'Looks right' } })

    const undone = await harness.call(
      'orchestration.accept',
      { dispatch: dispatch.id, undo: true, from: 'term_coord' },
      ctx
    )
    expect(undone).toMatchObject({ undone: true, duplicate: false, acceptance: null })
    expect(getDispatchAcceptance(db, dispatch.id)).toBeUndefined()
  })

  it('records a reply-awaiting dispatch as answered', async () => {
    const { ctx, dispatch } = await finishedWithQuestion('reply')
    await expect(
      harness.call('orchestration.accept', { dispatch: dispatch.id, from: 'term_coord' }, ctx)
    ).resolves.toMatchObject({ acceptance: { kind: 'answered', awaiting: 'reply' } })
  })

  it('records a report that waits on review as accepted when no question is open', async () => {
    const { ctx, dispatch } = await finishedWithQuestion('review', false)
    await expect(
      harness.call('orchestration.accept', { dispatch: dispatch.id, from: 'term_coord' }, ctx)
    ).resolves.toMatchObject({ acceptance: { kind: 'accepted', awaiting: 'review' } })
  })

  it('refuses the dispatch’s own worker, and a dispatch that does not wait on the user', async () => {
    const waiting = await finishedWithQuestion('review')
    await expect(
      harness.call(
        'orchestration.accept',
        { dispatch: waiting.dispatch.id, from: WORKER },
        waiting.ctx
      )
    ).rejects.toMatchObject({ code: 'forbidden' })
    harness.cleanup()

    // With no question left open and nothing declared, the dispatch waits on nobody.
    const plain = await finishedWithQuestion(null, false)
    await expect(
      harness.call(
        'orchestration.accept',
        { dispatch: plain.dispatch.id, from: 'term_coord' },
        plain.ctx
      )
    ).rejects.toMatchObject({ code: 'not_awaiting' })
    await expect(
      harness.call(
        'orchestration.accept',
        { dispatch: 'ctx_missing', from: 'term_coord' },
        plain.ctx
      )
    ).rejects.toMatchObject({ code: 'dispatch_not_found' })
  })
})
