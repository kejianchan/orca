import { afterEach, beforeEach, expect, it } from 'vitest'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  createFollowUpWorld,
  followUp,
  MAIN,
  type FollowUpWorld
} from './follow-up-chain.test-fixture'
import { deferFollowUpReview, recordDeferredFollowUpReview } from './deferred-follow-up-review'
import { checkFollowUpReview, settleFollowUpReview } from './follow-up-review'
import { listUnsettledHelperDecisions } from './helper-decisions'
import { listPendingReviews } from './pending-reviews'
import { archiveSettledDispatchOutcomes } from './session-relation-dispatch-state'
import { withReviewFacts } from './relation-review-facts'
import {
  acceptPluginSessionRelationDispatch,
  acceptSessionRelationDispatch
} from './session-relation-accept'
import type { SessionRelationStore } from './session-relation-store'

let world: FollowUpWorld
let db: OrchestrationDb
let store: SessionRelationStore
let dispatched: FollowUpWorld['dispatched']
let waiting: FollowUpWorld['waiting']

const target = (dispatchId: string, review?: 'accepted') =>
  checkFollowUpReview(db, { dispatchId, sender: 'agent', ...(review ? { review } : {}) })

beforeEach(async () => {
  world = await createFollowUpWorld()
  ;({ db, store, dispatched, waiting } = world)
})

afterEach(async () => {
  await world.dispose()
})

it('still asks about the delivery after its follow-ups failed, and a later success takes it over', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const once = await dispatched({ follows: first, status: 'failed' })
  const twice = await dispatched({ follows: once, status: 'failed' })

  expect(target(twice)).toMatchObject({ ok: false, code: 'review_required' })
  expect(target(twice, 'accepted')).toMatchObject({ ok: true, plan: { dispatchId: first } })
  expect(await waiting()).toEqual([first])

  await dispatched({ follows: twice, status: 'dispatched' })
  expect(await waiting()).toEqual([])
})

it('asks about an undecided delivery after a follow-up that waits on nothing', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const second = await dispatched({ follows: first })
  await settleFollowUpReview(
    db,
    store,
    { dispatchId: first, awaiting: 'review', decision: 'undecided' },
    followUp(second)
  )

  expect(target(second, 'accepted')).toMatchObject({ ok: true, plan: { dispatchId: first } })
  expect(await waiting()).toEqual([first])
})

it('takes the newer delivery over an undecided one, on the list and on the board', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const second = await dispatched({ follows: first, awaiting: 'review' })
  await settleFollowUpReview(
    db,
    store,
    { dispatchId: first, awaiting: 'review', decision: 'undecided' },
    followUp(second)
  )

  expect(target(second, 'accepted')).toMatchObject({ ok: true, plan: { dispatchId: second } })
  expect(await waiting()).toEqual([second])
  const board = withReviewFacts(db, await store.list())
  expect(board.find((entry) => entry.dispatchId === first)?.reviewDecision).toBeUndefined()
})

it("keeps a helper's decision while the follow-up to it has not confirmed its start", async () => {
  const parent = await dispatched({ awaiting: 'review' })
  const helper = await dispatched({ awaiting: 'reply', creator: parent })
  const next = await dispatched({ follows: helper, status: 'dispatched', creator: parent })
  db.db
    .prepare("INSERT INTO worker_dispatches (dispatch_id, state) VALUES (?, 'start_unknown')")
    .run(next)

  expect(listUnsettledHelperDecisions(db, parent).map((item) => item.dispatchId)).toEqual([helper])
})

it('keeps the older delivery listed when the newer one only asks a question', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const second = await dispatched({ follows: first, awaiting: 'reply' })
  await settleFollowUpReview(
    db,
    store,
    { dispatchId: first, awaiting: 'review', decision: 'undecided' },
    followUp(second)
  )

  expect(await waiting()).toEqual([first, second])
})

it("marks a delivery its failed follow-up left waiting, and keeps its helpers' decisions", async () => {
  const first = await dispatched({ awaiting: 'review' })
  const helper = await dispatched({ awaiting: 'reply', creator: first })
  await dispatched({ follows: first, status: 'failed' })

  const entry = async () =>
    withReviewFacts(db, await store.list()).find((e) => e.dispatchId === first)
  expect(await entry()).toMatchObject({
    stillWaiting: true,
    helperDecisions: [{ dispatchId: helper }]
  })

  await dispatched({ follows: (await store.list()).at(-1)!.dispatchId, status: 'dispatched' })
  expect((await entry())?.stillWaiting).toBeUndefined()
  expect((await entry())?.helperDecisions).toBeUndefined()
})

it("resolves a report path against the worker's workspace, and drops one it cannot place", async () => {
  const placed = await dispatched({ awaiting: 'review' })
  const lost = await dispatched({ awaiting: 'review' })
  db.db
    .prepare('UPDATE tasks SET result = ? WHERE 1')
    .run(JSON.stringify({ awaiting: 'review', reportPath: 'docs/report.md' }))
  await store.setChildWorkspaces([{ dispatchId: placed, childWorkspaceId: 'repo::/work/tree' }])

  const list = await listPendingReviews(db, store, {
    chatSessionId: MAIN,
    home: false,
    since: 0
  })

  expect(list.own.map((item) => [item.dispatchId, item.reportPath])).toEqual([
    [placed, '/work/tree/docs/report.md'],
    [lost, null]
  ])
})

for (const path of ['board', 'plugin'] as const) {
  it(`never records a kept choice after the owner recorded and undid it (${path})`, async () => {
    const first = await dispatched({ awaiting: 'review' })
    deferFollowUpReview(
      db,
      { dispatchId: first, awaiting: 'review', decision: 'accepted' },
      followUp('ctx_next')
    )
    for (const accepted of [true, false]) {
      await (path === 'board'
        ? acceptSessionRelationDispatch(db, store, {
            dispatchId: first,
            accepted,
            by: 'board',
            source: 'board'
          })
        : acceptPluginSessionRelationDispatch(db, store, {
            dispatchId: first,
            accepted,
            pluginKey: 'local.tasks'
          }))
    }

    await recordDeferredFollowUpReview(db, store, 'ctx_next')

    expect((await store.list()).find((e) => e.dispatchId === first)?.acceptance).toBeUndefined()
  })
}

it('still lists a delivery whose recordless follow-up failed, after the rows are gone', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const failed = await dispatched({ follows: first, status: 'failed', recorded: false })
  await archiveSettledDispatchOutcomes(db, store)
  db.db.prepare('DELETE FROM dispatch_contexts WHERE id IN (?, ?)').run(first, failed)

  expect((await store.list())[0]?.followUpFailed).toBe(true)
  expect(await waiting()).toEqual([first])
  expect(withReviewFacts(db, await store.list())[0]?.stillWaiting).toBe(true)
})

it('drops the failed mark once a later follow-up starts', async () => {
  const first = await dispatched({ awaiting: 'review' })
  const failed = await dispatched({ follows: first, status: 'failed', recorded: false })
  await archiveSettledDispatchOutcomes(db, store)

  await dispatched({ follows: failed, status: 'dispatched' })
  await archiveSettledDispatchOutcomes(db, store)

  const record = (await store.list()).find((entry) => entry.dispatchId === first)
  expect(record?.followUpFailed).toBeUndefined()
})
