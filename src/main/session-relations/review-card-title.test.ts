import { afterEach, beforeEach, expect, it } from 'vitest'
import { createFollowUpWorld, MAIN, type FollowUpWorld } from './follow-up-chain.test-fixture'
import { listPendingReviews } from './pending-reviews'
import { archiveSettledDispatchOutcomes } from './session-relation-dispatch-state'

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
