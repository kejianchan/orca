// One chain with a result still waiting on review and a newer question waiting on an answer.
import { afterEach, beforeEach, expect, it } from 'vitest'
import { getDispatchAcceptance } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import { deferFollowUpReview, recordDeferredFollowUpReview } from './deferred-follow-up-review'
import { createFollowUpWorld, followUp, type FollowUpWorld } from './follow-up-chain.test-fixture'
import { checkFollowUpReview, settleFollowUpReview } from './follow-up-review'
import { acceptSessionRelationDispatch } from './session-relation-accept'

let world: FollowUpWorld
let result: string
let question: string
let next: string

beforeEach(async () => {
  world = await createFollowUpWorld()
  result = await world.dispatched({ awaiting: 'review' })
  question = await world.dispatched({ follows: result, awaiting: 'reply' })
  await settleFollowUpReview(
    world.db,
    world.store,
    { dispatchId: result, awaiting: 'review', decision: 'undecided' },
    followUp(question)
  )
  next = ''
})

/** The follow-up to the question, created after the check as a send does. */
async function start(): Promise<string> {
  next ||= await world.dispatched({ follows: question, status: 'dispatched' })
  return next
}

afterEach(async () => {
  await world.dispose()
})

type Input = Omit<Parameters<typeof checkFollowUpReview>[1], 'dispatchId'>
const check = (input: Input) => checkFollowUpReview(world.db, { dispatchId: question, ...input })
const planFor = (input: Input) => {
  const checked = check(input)
  if (!checked.ok || !checked.plan) {
    throw new Error('expected a plan')
  }
  return checked.plan
}
const settle = async (input: Input) => {
  const plan = planFor(input)
  return settleFollowUpReview(world.db, world.store, plan, followUp(await start()))
}
const kinds = () =>
  [result, question].map((id) => getDispatchAcceptance(world.db, id)?.kind ?? null)

it('requires --review while the result still waits', () => {
  expect(check({ sender: 'agent' })).toMatchObject({ ok: false, code: 'review_required' })
  expect(check({ sender: 'agent', addressed: result })).toMatchObject({ code: 'review_required' })
})

it('records an acceptance sent to the result and leaves the question waiting', async () => {
  expect(await settle({ sender: 'agent', review: 'accepted', addressed: result })).toEqual({
    recorded: 'accepted',
    question: { dispatchId: question, recorded: 'undecided' }
  })
  expect(kinds()).toEqual(['accepted', null])
  expect(await world.waiting()).toEqual([question])
})

it('keeps requested changes on the result, not on the question', async () => {
  expect(await settle({ sender: 'agent', review: 'changes', addressed: result })).toEqual({
    recorded: 'changes',
    question: { dispatchId: question, recorded: 'undecided' }
  })
  expect(kinds()).toEqual([null, null])
  expect(await world.waiting()).toEqual([question])
})

for (const [review, recorded] of [
  ['accepted', 'answered'],
  ['changes', 'answered'],
  ['undecided', 'undecided']
] as const) {
  for (const confirmed of ['at once', 'later'] as const) {
    it(`never accepts the result from a ${review} follow-up sent to the question (${confirmed})`, async () => {
      const input = { sender: 'agent', review, addressed: question } as const
      if (confirmed === 'at once') {
        expect(await settle(input)).toEqual({
          recorded: 'undecided',
          question: { dispatchId: question, recorded }
        })
      } else {
        const plan = planFor(input)
        world.unseen(await start())
        deferFollowUpReview(world.db, plan, followUp(next))
        await recordDeferredFollowUpReview(world.db, world.store, next)
      }

      expect(kinds()).toEqual([null, recorded === 'answered' ? 'answered' : null])
    })
  }
}

it('leaves both waiting for undecided, a person in the app and an Orca resend', async () => {
  for (const input of [
    { sender: 'agent', review: 'undecided', addressed: question },
    { sender: 'person', addressed: question },
    { sender: 'orca' }
  ] as const) {
    expect(await settle(input)).toEqual({
      recorded: 'undecided',
      question: { dispatchId: question, recorded: 'undecided' }
    })
  }
  expect(await world.waiting()).toEqual([result, question])
})

it('records the acceptance even when the question cannot be recorded', async () => {
  const plan = planFor({ sender: 'agent', review: 'accepted', addressed: result })
  const outcome = await settleFollowUpReview(
    world.db,
    world.store,
    { ...plan, question: { dispatchId: 'ctx_gone', decision: 'accepted' } },
    followUp(await start())
  )

  expect(outcome).toMatchObject({ recorded: 'accepted', question: { recorded: null } })
  expect(outcome.question?.error).toBeTruthy()
})

for (const acted of ['result', 'question'] as const) {
  it(`records a kept choice for the other one when the owner acted on the ${acted}`, async () => {
    const plan = planFor({ sender: 'agent', review: 'accepted', addressed: question })
    world.unseen(await start())
    deferFollowUpReview(world.db, plan, followUp(next))
    const dispatchId = acted === 'result' ? result : question
    for (const accepted of [true, false]) {
      await acceptSessionRelationDispatch(world.db, world.store, {
        dispatchId,
        accepted,
        by: 'board',
        source: 'board'
      })
    }

    await recordDeferredFollowUpReview(world.db, world.store, next)

    expect(kinds()).toEqual(acted === 'result' ? [null, 'answered'] : [null, null])
  })
}
