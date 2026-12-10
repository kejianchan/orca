import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import { createRootDispatch } from '../../../../orchestration/db/root-dispatch-test-fixture'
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

describe('orchestration.accept', () => {
  const harness = createOrchestrationRpcHarness()
  afterEach(() => {
    harness.cleanup()
    relationStore = new SessionRelationStore(mkdtempSync(join(storeDir, 'case-')))
  })
  afterAll(() => rmSync(storeDir, { recursive: true, force: true }))

  async function finishedWithQuestion(awaiting: 'review' | 'reply' | null) {
    const { db, runtime, ctx, activeRunId } = harness.setup()
    if (!activeRunId) {
      throw new Error('the harness starts a Run')
    }
    vi.spyOn(runtime, 'notifyMessageArrived').mockImplementation(() => {})
    const task = db.createTask({ spec: 'investigate' })
    const dispatch = createRootDispatch(db, task.id, WORKER)
    const { message: question } = db.createQuestion({
      runId: activeRunId,
      dispatchId: dispatch.id,
      askerHandle: WORKER,
      question: 'Commit it?'
    })
    await harness.call(
      'orchestration.send',
      {
        from: WORKER,
        subject: 'done',
        type: 'worker_done',
        payload: JSON.stringify({
          taskId: task.id,
          dispatchId: dispatch.id,
          outcome: 'succeeded',
          ...(awaiting ? { awaiting } : {})
        })
      },
      ctx
    )
    return { db, ctx, dispatch, question }
  }

  it('refuses a reply to the closed question with send and accept as the next steps', async () => {
    const { db, ctx, dispatch, question } = await finishedWithQuestion('review')
    expect(db.getQuestion(question.id)?.status).toBe('closed')
    const messagesBefore = db.db.prepare('SELECT COUNT(*) AS n FROM messages').get()
    await expect(
      harness.call('orchestration.reply', { id: question.id, body: 'Yes', from: 'term_coord' }, ctx)
    ).rejects.toMatchObject({
      code: 'dispatch_inactive',
      message: expect.stringContaining(
        `Question ${question.id} was closed when Dispatch ${dispatch.id} finished (its report waits on the user's review)`
      ),
      data: { effectsApplied: false, awaiting: 'review', dispatchId: dispatch.id }
    })
    await expect(
      harness.call('orchestration.reply', { id: question.id, body: 'Yes', from: 'term_coord' }, ctx)
    ).rejects.toThrow(`orca orchestration accept --dispatch ${dispatch.id}`)
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM messages').get()).toEqual(messagesBefore)
  })

  it('records the acceptance once, keeps it on a repeat, and the undo removes it', async () => {
    const { db, ctx, dispatch, question } = await finishedWithQuestion('review')
    const first = await harness.call(
      'orchestration.accept',
      { dispatch: dispatch.id, note: 'Looks right', from: 'term_coord' },
      ctx
    )
    expect(first).toMatchObject({
      dispatchId: dispatch.id,
      undone: false,
      duplicate: false,
      acceptance: { kind: 'accepted', awaiting: 'review', note: 'Looks right', source: 'cli' }
    })
    expect(getDispatchAcceptance(db, dispatch.id)).toMatchObject({ kind: 'accepted' })

    const again = await harness.call(
      'orchestration.accept',
      { dispatch: dispatch.id, from: 'term_coord' },
      ctx
    )
    expect(again).toMatchObject({ duplicate: true, acceptance: { note: 'Looks right' } })
    // Once accepted, the closed question's refusal stops offering accept.
    const refusal = await harness
      .call('orchestration.reply', { id: question.id, body: 'Yes', from: 'term_coord' }, ctx)
      .catch((error: unknown) => error)
    expect(String(refusal)).toContain(`was closed when Dispatch ${dispatch.id} finished, so`)
    expect(String(refusal)).not.toContain('accept --dispatch')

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

    const plain = await finishedWithQuestion(null)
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
