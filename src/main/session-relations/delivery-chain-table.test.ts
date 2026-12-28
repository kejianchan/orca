// Every pairing of an older delivery and what followed it: the waiting list, the board's data and the follow-up
// check must all say the same thing.
import { expect, it } from 'vitest'
import { createFollowUpWorld, followUp } from './follow-up-chain.test-fixture'
import { checkFollowUpReview, settleFollowUpReview } from './follow-up-review'
import { withReviewFacts } from './relation-review-facts'
import { acceptSessionRelationDispatch } from './session-relation-accept'

const OLDER = ['review', 'reply'] as const
const LATER = ['review', 'reply', 'silent', 'failed', 'unseen'] as const
const DECISIONS = ['none', 'undecided', 'changes', 'accepted'] as const

type Older = (typeof OLDER)[number]
type Later = (typeof LATER)[number]
type Decision = (typeof DECISIONS)[number]

/** The rule of the contract's sections 6 and 7, stated once for the whole table. */
function olderWaits(older: Older, later: Later, decision: Decision): boolean {
  if (decision === 'accepted' || decision === 'changes') {
    return false
  }
  if (later === 'review' || (later === 'reply' && older === 'reply')) {
    return false
  }
  // A follow-up that started took it over, unless the owner had not decided.
  return decision === 'undecided' || later === 'failed' || later === 'unseen'
}

const cases = OLDER.flatMap((older) =>
  LATER.flatMap((later) =>
    DECISIONS.flatMap((decision) =>
      [false, true].map((failedBetween) => ({ older, later, decision, failedBetween }))
    )
  )
)

it.each(cases)(
  'older $older, later $later, decision $decision, failed between $failedBetween',
  async ({ older, later, decision, failedBetween }) => {
    const world = await createFollowUpWorld()
    try {
      const { db, store, dispatched } = world
      const first = await dispatched({ awaiting: older })
      const between = failedBetween ? await dispatched({ follows: first, status: 'failed' }) : first
      const second = await dispatched({
        follows: between,
        status: later === 'failed' ? 'failed' : later === 'unseen' ? 'dispatched' : 'completed',
        ...(later === 'review' || later === 'reply' ? { awaiting: later } : {})
      })
      if (later === 'unseen') {
        world.unseen(second)
      }
      if (decision === 'accepted') {
        await acceptSessionRelationDispatch(db, store, {
          dispatchId: first,
          accepted: true,
          by: 'board',
          source: 'board'
        })
      } else if (decision !== 'none') {
        // A reply's "changes" is an answer, so the decision itself is stored as a review's would be.
        await settleFollowUpReview(
          db,
          store,
          { dispatchId: first, awaiting: 'review', decision },
          followUp(second)
        )
      }

      const firstWaits = olderWaits(older, later, decision)
      const secondWaits = later === 'review' || later === 'reply'
      expect(await world.waiting()).toEqual([
        ...(firstWaits ? [first] : []),
        ...(secondWaits ? [second] : [])
      ])

      const board = withReviewFacts(db, await store.list()).find((e) => e.dispatchId === first)
      expect(board?.stillWaiting ?? false).toBe(firstWaits)
      expect(board?.reviewDecision === 'undecided').toBe(
        decision === 'undecided' &&
          !(later === 'review' || (later === 'reply' && older === 'reply'))
      )

      // A follow-up still running takes mail instead: there is nothing to check.
      if (later === 'unseen') {
        return
      }
      const open = [
        ...(secondWaits ? [{ id: second, awaiting: later }] : []),
        ...(firstWaits ? [{ id: first, awaiting: older }] : [])
      ]
      const target = open.find((item) => item.awaiting === 'review') ?? open[0]
      const asked = open[0]?.awaiting === 'reply' && target?.id !== open[0].id ? open[0] : null
      const ask = { dispatchId: second, sender: 'agent' } as const

      expect(checkFollowUpReview(db, { ...ask, review: 'accepted' })).toMatchObject(
        target
          ? { ok: true, plan: { dispatchId: target.id } }
          : { ok: false, code: 'review_not_applicable' }
      )
      const stated = checkFollowUpReview(db, { ...ask, review: 'accepted' })
      expect(stated.ok ? stated.plan?.question?.dispatchId : undefined).toBe(asked?.id)
      expect(checkFollowUpReview(db, ask).ok).toBe(target?.awaiting !== 'review')
    } finally {
      await world.dispose()
    }
  }
)
