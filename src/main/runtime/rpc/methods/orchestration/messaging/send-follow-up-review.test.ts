import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setAppEnvironment } from '#shared/app-lifecycle/app-environment'
import { testOrcaSessionId } from '#shared/agent-session/identity/orca-session-address-test-fixture'
import { getDispatchAcceptance } from '../../../../orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import { readReviewDecisions } from '../../../../orchestration/db/dispatch-acceptance/dispatch-review-store'
import { isOpenDelivery, readDeliveryFacts } from '../../../../../session-relations/delivery-chain'
import { getFollowUpDispatch } from '../../../../orchestration/db/dispatch-context/worker-follow-up-lineage'
import { formatMessageBanner } from '../../../../orchestration/mailbox/formatting/message-formatting'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerProcessIncarnation
} from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { RpcDispatcher } from '../../../dispatcher'
import {
  ADDRESS_X,
  createSessionCallerHarness,
  idOf,
  orchestrationRequest,
  resultOf,
  SESSION_X,
  sessionRecord,
  type SessionCallerHarness,
  WORKSPACE_X
} from '../../../orchestration/callers/session.test-fixture'
import { prepareFollowUpReview, recordFollowUpReview } from './follow-up-review-send'
import { registerWorkerStartWait } from '../worker/start/readiness/worker-start-waits'
import { recordDeferredFollowUpReview } from '../../../../../session-relations/deferred-follow-up-review'
import { acceptSessionRelationDispatch } from '../../../../../session-relations/session-relation-accept'
import { getSessionRelationStore } from '../../../../../session-relations/session-relation-store'
import { startResendFollowUp } from './resend-follow-up'
import { ORCHESTRATION_SEND_METHODS } from './send-methods'

const hostRef = vi.hoisted((): { current: object | null } => ({ current: null }))
vi.mock(
  '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry',
  () => ({
    getStructuredAgentSessionHost: () => hostRef.current,
    onStructuredAgentSessionHostChanged: () => () => {}
  })
)

// Kept real; watched so a test can await the record the start wait runs on its own.
vi.mock('../../../../../session-relations/deferred-follow-up-review', { spy: true })
// Kept real; watched so a test can await the follow-up a late answer starts.
vi.mock('./resend-follow-up', { spy: true })

const WORKER = testOrcaSessionId('9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d')
const HELPER = testOrcaSessionId('1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e')
let h: SessionCallerHarness
let dispatcher: RpcDispatcher
let runId: string
let userData: string
const visible = new Set<string>()

/** A finished worker of `creator` whose report declared what it waits on. */
function finished(
  sessionId: string,
  awaiting: 'review' | 'reply',
  creator: Parameters<typeof h.db.workerStarts.createStartingWorkerDispatch>[0]['creator'],
  /** A question the worker asked before reporting, and nobody answered. */
  question?: string
) {
  h.records.set(sessionId, sessionRecord(sessionId))
  const { dispatch, task } = h.db.workerStarts.createStartingWorkerDispatch({
    taskSpec: 'Export orders',
    taskRunId: runId,
    creator,
    maxDepth: 3,
    startOptions: { agent: 'claude' },
    runtimeEpoch: h.runtime.parts.host.getRuntimeId()
  })
  h.db.workerAuthority.prepareStartingWorkerAuthority({
    dispatchId: dispatch.id,
    handle: mintStructuredWorkerHandle(),
    paneKey: mintStructuredWorkerPaneKey(sessionId),
    processIncarnation: structuredWorkerProcessIncarnation(sessionId),
    hostScope: JSON.stringify({ kind: 'local', hostId: 'local' }),
    worktreeId: WORKSPACE_X,
    setupState: 'not_applicable',
    effects: [],
    terminalOwnership: 'created'
  })
  h.db.db
    .prepare('UPDATE dispatch_contexts SET assignee_orca_session_id = ? WHERE id = ?')
    .run(sessionId, dispatch.id)
  h.db.workerDispatches.markWorkerDispatchReady(dispatch.id)
  visible.add(sessionId)
  if (question) {
    h.db.questions.createQuestion({
      runId,
      dispatchId: dispatch.id,
      askerHandle: `dispatch:${dispatch.id}`,
      question
    })
  }
  h.db.workerReports.settleWorkerReport({
    taskId: task.id,
    dispatchId: dispatch.id,
    outcome: 'succeeded',
    result: JSON.stringify({ awaiting, subject: 'Pick a format', body: 'CSV or Excel' })
  })
  return dispatch.id
}

const send = (dispatchId: string, more: Record<string, unknown> = {}) =>
  dispatcher.dispatch(
    orchestrationRequest(
      'orchestration.send',
      { from: ADDRESS_X, to: `dispatch:${dispatchId}`, subject: 'Round two', ...more },
      { sessionId: SESSION_X }
    )
  )

beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'orca-follow-up-review-'))
  setAppEnvironment({
    getPath: () => userData,
    getAppPath: () => userData,
    getVersion: () => '0.0.0',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  visible.clear()
  visible.add(SESSION_X)
  h = createSessionCallerHarness(hostRef, () => ({ present: true, sessionIds: [...visible] }))
  h.records.set(SESSION_X, sessionRecord(SESSION_X))
  const accepted: Pick<StructuredAgentSessionHost, 'send'> & {
    tabs: Pick<StructuredAgentSessionHost['tabs'], 'isSessionTabVisible'>
  } = {
    tabs: { isSessionTabVisible: (sessionId) => visible.has(sessionId) },
    send: async (_caller, request) => ({
      ok: true,
      replayed: false,
      fence: 7,
      cursor: { epoch: 'test', sequence: 1 },
      value: {
        clientMessageId: request.envelope.clientOperationId,
        submission: {
          clientMessageId: request.envelope.clientOperationId,
          fence: 7,
          payloadFingerprint: 'follow-up-task',
          dispatchState: 'accepted',
          providerItemId: 'turn-1',
          reason: null,
          submittedAt: 1,
          resolvedAt: 2
        }
      }
    })
  }
  Object.assign(hostRef.current!, { captureAgentStartDestination: () => null }, accepted, {
    revealSession: async (sessionId: string) => ({
      sessionId,
      workspaceId: WORKSPACE_X,
      agent: 'claude',
      readable: true
    })
  })
  const git = { path: '/work/x', head: 'abc', branch: 'main', isBare: false, isMainWorktree: false }
  vi.spyOn(h.runtime.parts.catalog, 'showManagedTerminalWorkspace').mockResolvedValue({
    ...git,
    git,
    id: WORKSPACE_X,
    repoId: 'repo_1',
    parentWorktreeId: null,
    childWorktreeIds: [],
    lineage: null,
    displayName: 'Worker workspace',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  })
  vi.spyOn(h.runtime.parts.workers, 'validateOrchestrationAgentLauncher').mockReturnValue()
  vi.spyOn(h.runtime.parts.chatHost, 'getStructuredAgentSessionCreateSupport').mockResolvedValue({
    supported: true
  })
  vi.spyOn(h.runtime.parts.chats, 'publishStructuredAgentSessionTab').mockImplementation(
    async (input) => {
      visible.add(input.sessionId)
    }
  )
  runId = idOf(
    resultOf(
      await h.dispatch(
        orchestrationRequest(
          'orchestration.runCreate',
          { from: ADDRESS_X, objective: 'Review follow-ups' },
          { sessionId: SESSION_X }
        )
      )
    ).run
  )
  dispatcher = new RpcDispatcher({ runtime: h.runtime, methods: ORCHESTRATION_SEND_METHODS })
})

afterEach(() => {
  h.close()
  vi.restoreAllMocks()
  vi.mocked(recordDeferredFollowUpReview).mockClear()
  vi.mocked(startResendFollowUp).mockClear()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
})

it('refuses a follow-up that states nothing about a waiting delivery, and starts none', async () => {
  const dispatchId = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })

  expect(await send(dispatchId)).toMatchObject({ ok: false, error: { code: 'review_required' } })
  expect(getFollowUpDispatch(h.db, dispatchId)).toBeUndefined()
  expect(h.db.inbox.getUnreadMessages(`dispatch:${dispatchId}`)).toEqual([])
})

it('records the stated acceptance once the follow-up started and says how to undo it', async () => {
  const dispatchId = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })

  const receipt = resultOf(await send(dispatchId, { review: 'accepted' }))

  expect(receipt.review).toEqual({
    dispatchId,
    recorded: 'accepted',
    undoCommand: `orca orchestration accept --dispatch ${dispatchId} --undo`
  })
  expect(getDispatchAcceptance(h.db, dispatchId)?.note).toBe('随续派「Round two」记录')
})

it('leaves nothing waiting or accepted on a dispatch whose question is answered late', async () => {
  const creator = { kind: 'session', orcaSessionId: SESSION_X } as const
  const dispatchId = finished(WORKER, 'reply', creator, 'Which format?')
  const questionId = h.db.inbox
    .getAllMessages(`run:${runId}`)
    .find(({ type }) => type === 'question')!.id

  resultOf(
    await h.dispatch(
      orchestrationRequest(
        'orchestration.reply',
        { from: ADDRESS_X, id: questionId, body: 'CSV' },
        { sessionId: SESSION_X }
      )
    )
  )

  // Whatever the follow-up records, it has recorded by the time it resolves.
  const resending = vi.mocked(startResendFollowUp)
  await vi.waitFor(() => expect(resending).toHaveBeenCalled())
  await Promise.all(resending.mock.results.map((result) => result.value))
  expect(getFollowUpDispatch(h.db, dispatchId)).toBeDefined()
  expect(getDispatchAcceptance(h.db, dispatchId)).toBeUndefined()
  expect(readReviewDecisions(h.db, [dispatchId])).toEqual(new Map())
  expect(isOpenDelivery(readDeliveryFacts(h.db, [dispatchId]), dispatchId)).toBe(false)
})

it("adds a helper's open decision after the report of the worker that sent it", () => {
  const parent = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })
  const row = h.db.dispatches.getDispatchContextById(parent)!
  const helper = finished(HELPER, 'reply', { kind: 'session', orcaSessionId: WORKER })
  h.db.db
    .prepare('UPDATE dispatch_contexts SET creator_dispatch_id = ? WHERE id = ?')
    .run(row.id, helper)
  const report = h.db.messages.insertMessage({
    runId,
    from: `dispatch:${parent}`,
    to: `run:${runId}`,
    subject: 'Done',
    type: 'worker_done',
    payload: JSON.stringify({ dispatchId: parent })
  })

  const banner = formatMessageBanner(report, { senderRecords: h.db })

  expect(banner).toContain('[Orca] 1 decision')
  expect(banner).toContain(`CSV or Excel (dispatch ${helper})`)
})

it('gives no command to record by hand while the follow-up has not confirmed its start', async () => {
  const dispatchId = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })

  const review = await recordFollowUpReview(
    { runtime: h.runtime },
    {
      plan: { dispatchId, awaiting: 'review', decision: 'accepted' },
      sender: 'agent',
      ownerMark: 0
    },
    { receipt: { dispatchId: 'ctx_next', state: 'outcome_unknown' }, title: 'Round two' }
  )

  expect(review?.error).toContain('records this once')
  expect(review).not.toHaveProperty('recordCommand')
})

for (const state of ['ready', 'starting', 'outcome_unknown']) {
  it(`leaves alone what the owner recorded and undid while a follow-up was starting (${state})`, async () => {
    const dispatchId = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })
    const followUp = finished(HELPER, 'reply', { kind: 'session', orcaSessionId: WORKER })
    const prepared = prepareFollowUpReview(
      { runtime: h.runtime },
      { review: 'accepted' },
      `dispatch:${dispatchId}`
    )!
    const store = getSessionRelationStore(userData)
    for (const accepted of [true, false]) {
      await acceptSessionRelationDispatch(h.db, store, {
        dispatchId,
        accepted,
        by: 'board',
        source: 'board'
      })
    }
    registerWorkerStartWait(followUp, async () => {})

    const review = await recordFollowUpReview({ runtime: h.runtime }, prepared, {
      receipt: { dispatchId: followUp, state },
      title: 'Round two'
    })
    // Each path ends in its own way: at once, when the start wait ends, or when the follow-up is seen to start.
    if (state === 'starting') {
      const recording = vi.mocked(recordDeferredFollowUpReview)
      await vi.waitFor(() => expect(recording).toHaveBeenCalled())
      await Promise.all(recording.mock.results.map((result) => result.value))
    } else if (state === 'outcome_unknown') {
      await recordDeferredFollowUpReview(h.db, store, followUp)
    }

    expect(getDispatchAcceptance(h.db, dispatchId)).toBeUndefined()
    expect(review).not.toHaveProperty('recordCommand')
  })
}

/** A result still waiting and a newer question of the same chain. */
function bothWaiting(): { result: string; question: string } {
  const result = finished(WORKER, 'review', { kind: 'session', orcaSessionId: SESSION_X })
  const question = finished(HELPER, 'reply', { kind: 'session', orcaSessionId: SESSION_X })
  h.db.db
    .prepare('UPDATE dispatch_contexts SET follow_up_of_dispatch_id = ? WHERE id = ?')
    .run(result, question)
  h.db.db
    .prepare(
      "INSERT INTO dispatch_review_decisions (dispatch_id, decision, decided_at) VALUES (?, 'undecided', 1)"
    )
    .run(result)
  return { result, question }
}

it('records the one a follow-up was sent to, and reports both with their own commands', async () => {
  const { result, question } = bothWaiting()

  const receipt = resultOf(await send(question, { review: 'accepted' }))

  expect(receipt.review).toEqual({
    dispatchId: result,
    recorded: 'undecided',
    note: expect.stringContaining('only the one this follow-up was sent to'),
    question: {
      dispatchId: question,
      recorded: 'answered',
      undoCommand: `orca orchestration accept --dispatch ${question} --undo`
    }
  })
  expect(getDispatchAcceptance(h.db, result)).toBeUndefined()
})

for (const state of ['starting', 'outcome_unknown']) {
  it(`never accepts the result when a follow-up to the question is confirmed later (${state})`, async () => {
    const { result, question } = bothWaiting()
    const followUp = finished(testOrcaSessionId('2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f'), 'reply', {
      kind: 'session',
      orcaSessionId: SESSION_X
    })
    const prepared = prepareFollowUpReview(
      { runtime: h.runtime },
      { review: 'accepted' },
      `dispatch:${question}`
    )!
    registerWorkerStartWait(followUp, async () => {})

    await recordFollowUpReview({ runtime: h.runtime }, prepared, {
      receipt: { dispatchId: followUp, state },
      title: 'Round two'
    })
    if (state === 'starting') {
      const recording = vi.mocked(recordDeferredFollowUpReview)
      await vi.waitFor(() => expect(recording).toHaveBeenCalled())
      await Promise.all(recording.mock.results.map((entry) => entry.value))
    } else {
      await recordDeferredFollowUpReview(h.db, getSessionRelationStore(userData), followUp)
    }

    expect(getDispatchAcceptance(h.db, result)).toBeUndefined()
    expect(getDispatchAcceptance(h.db, question)?.kind).toBe('answered')
  })
}
