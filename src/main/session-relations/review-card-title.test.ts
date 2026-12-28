import { afterEach, beforeEach, expect, it } from 'vitest'
import { createFollowUpWorld, MAIN, type FollowUpWorld } from './follow-up-chain.test-fixture'
import { listPendingReviews } from './pending-reviews'
import { withReviewFacts } from './relation-review-facts'
import {
  archiveSettledDispatchOutcomes,
  listSessionRelationsWithLiveState
} from './session-relation-dispatch-state'

const AUTO = 'New messages'

let world: FollowUpWorld

beforeEach(async () => {
  world = await createFollowUpWorld()
})

afterEach(async () => {
  await world.dispose()
})

const titles = async (): Promise<string[]> =>
  (
    await listPendingReviews(world.db, world.store, {
      chatSessionId: MAIN,
      home: false,
      since: 0
    })
  ).own.map((item) => item.title)

it("titles a delivery with its report's subject, also after an automatic follow-up", async () => {
  await world.dispatched({ awaiting: 'review', subject: 'Export is ready' })
  const first = await world.dispatched({ awaiting: 'reply', subject: 'Plan to confirm' })
  await world.dispatched({ follows: first, awaiting: 'reply', title: AUTO, subject: 'New plan' })

  expect(await titles()).toEqual(['Export is ready', 'New plan'])
})

it('looks back past automatic follow-ups without a subject, also once rows are cleaned', async () => {
  const first = await world.dispatched({ title: 'Owner additions', subject: 'Old subject' })
  const second = await world.dispatched({ follows: first, title: AUTO })
  const third = await world.dispatched({
    follows: second,
    title: AUTO,
    awaiting: 'review',
    subject: '  '
  })
  await archiveSettledDispatchOutcomes(world.db, world.store)
  const clean = world.db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?')

  expect(await titles()).toEqual(['Owner additions'])
  clean.run(first)
  clean.run(second)
  expect(await titles()).toEqual(['Owner additions'])
  clean.run(third)
  expect(await titles()).toEqual(['Owner additions'])
})

it("titles a helper's decision on the board the same way, also once earlier rounds are cleaned", async () => {
  const parent = await world.dispatched()
  const first = await world.dispatched({ creator: parent, title: 'Owner additions' })
  await world.dispatched({ creator: parent, follows: first, title: AUTO, awaiting: 'reply' })
  const board = async (): Promise<string[] | undefined> =>
    withReviewFacts(world.db, await world.store.list())
      .find((entry) => entry.dispatchId === parent)
      ?.helperDecisions?.map((item) => item.title)
  await archiveSettledDispatchOutcomes(world.db, world.store)

  expect(await board()).toEqual(['Owner additions'])
  world.db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(first)
  expect(await board()).toEqual(['Owner additions'])
})

it('offers a stand-in name only for an automatic follow-up that has one, also from records', async () => {
  const plain = await world.dispatched({ subject: 'Plain subject' })
  const first = await world.dispatched({ title: 'Owner additions' })
  const second = await world.dispatched({ follows: first, title: AUTO })
  const reported = await world.dispatched({ title: AUTO, subject: 'Query without login' })
  const unknown = await world.dispatched({ title: AUTO })
  await archiveSettledDispatchOutcomes(world.db, world.store)
  const names = async (db: FollowUpWorld['db'] | null): Promise<(string | undefined)[]> => {
    const { relations } = await listSessionRelationsWithLiveState(db, world.store)
    return [plain, second, reported, unknown].map(
      (id) => relations.find((entry) => entry.dispatchId === id)?.autoFollowUpTitle
    )
  }

  expect(await names(world.db)).toEqual([
    undefined,
    'Owner additions',
    'Query without login',
    undefined
  ])
  // Records keep no report subject.
  expect(await names(null)).toEqual([undefined, 'Owner additions', undefined, undefined])
  for (const id of [first, second, reported]) {
    world.db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(id)
  }
  expect(await names(world.db)).toEqual([undefined, 'Owner additions', undefined, undefined])
})
