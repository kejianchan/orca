// Chains of a delivery and up to two things that followed it: the waiting list, the board's data and the
// follow-up check must say the same, before and after the dispatch rows are retired.
import { expect, it } from 'vitest'
import { createFollowUpWorld, followUp, type FollowUpWorld } from './follow-up-chain.test-fixture'
import { checkFollowUpReview, settleFollowUpReview } from './follow-up-review'
import { withReviewFacts } from './relation-review-facts'
import { acceptSessionRelationDispatch } from './session-relation-accept'
import { archiveSettledDispatchOutcomes } from './session-relation-dispatch-state'

/** `lost` failed before it got a relation record. */
type Kind = 'review' | 'reply' | 'silent' | 'failed' | 'lost' | 'unseen'
type Decision = 'none' | 'undecided' | 'changes' | 'accepted'
type Between = 'nothing' | 'failed' | 'lost'
type Case = {
  older: 'review' | 'reply'
  later: Kind
  last: Kind | 'nothing'
  decision: Decision
  between: Between
}

const asks = (kind: Kind): boolean => kind === 'review' || kind === 'reply'
const started = (kind: Kind): boolean => asks(kind) || kind === 'silent'

/** The contract's rule for one dispatch of the chain, given what followed it. */
function waits(kind: Kind, decision: Decision, followers: readonly Kind[]): boolean {
  if (!asks(kind) || decision === 'accepted' || decision === 'changes') {
    return false
  }
  if (followers.some((next) => next === 'review' || next === kind)) {
    return false
  }
  // A follow-up that started took it over, unless the owner had not decided.
  return decision === 'undecided' || !followers.some(started)
}

const cases: Case[] = (['review', 'reply'] as const).flatMap((older) =>
  (['review', 'reply', 'silent', 'failed', 'lost', 'unseen'] as const).flatMap((later) =>
    (['nothing', 'silent', 'review', 'reply', 'failed'] as const)
      // One still starting has nothing after it yet.
      .filter((last) => later !== 'unseen' || last === 'nothing')
      .flatMap((last) =>
        (['none', 'undecided', 'changes', 'accepted'] as const).flatMap((decision) =>
          (['nothing', 'failed', 'lost'] as const)
            .filter((between) => last === 'nothing' || between !== 'failed')
            .map((between) => ({ older, later, last, decision, between }))
        )
      )
  )
)

async function add(world: FollowUpWorld, follows: string, kind: Kind): Promise<string> {
  const id = await world.dispatched({
    follows,
    status:
      kind === 'failed' || kind === 'lost'
        ? 'failed'
        : kind === 'unseen'
          ? 'dispatched'
          : 'completed',
    ...(kind === 'review' || kind === 'reply' ? { awaiting: kind } : {}),
    recorded: kind !== 'lost'
  })
  if (kind === 'unseen') {
    world.unseen(id)
  }
  return id
}

async function boardMarks(world: FollowUpWorld, ids: readonly string[]): Promise<boolean[]> {
  const board = withReviewFacts(world.db, await world.store.list())
  return ids.map((id) => board.find((e) => e.dispatchId === id)?.stillWaiting ?? false)
}

/** Both a result and a newer question wait: the one sent to is recorded, the other keeps waiting. */
function expectEachSender(
  world: FollowUpWorld,
  chain: { latest: string; result: string; question: string; other: string }
): void {
  const { latest, result, question, other } = chain
  for (const addressed of [result, question, other]) {
    for (const sender of ['agent', 'person', 'orca'] as const) {
      for (const review of ['accepted', 'changes', 'undecided'] as const) {
        const stated = sender === 'agent' ? review : undefined
        const toQuestion = addressed === question
        const answered = review === 'undecided' ? 'undecided' : 'accepted'
        expect(
          checkFollowUpReview(world.db, {
            dispatchId: latest,
            addressed,
            sender,
            ...(stated ? { review: stated } : {})
          }),
          `${sender} ${review} to ${addressed === result ? 'result' : toQuestion ? 'question' : 'other'}`
        ).toEqual({
          ok: true,
          plan: {
            dispatchId: result,
            awaiting: 'review',
            decision: stated && !toQuestion ? stated : 'undecided',
            question: {
              dispatchId: question,
              decision: stated && toQuestion ? answered : 'undecided'
            }
          }
        })
      }
    }
  }
}

it.each(cases)(
  '$older then $between, $later, $last with $decision',
  async ({ older, later, last, decision, between }) => {
    const world = await createFollowUpWorld()
    try {
      const { db, store } = world
      const first = await world.dispatched({ awaiting: older })
      const chain: { id: string; kind: Kind }[] = [{ id: first, kind: older }]
      for (const kind of [between, later, last]) {
        if (kind !== 'nothing') {
          chain.push({ id: await add(world, chain.at(-1)!.id, kind), kind })
        }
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
          followUp(chain[1]!.id)
        )
      }

      const kinds = chain.map((item) => item.kind)
      const open = chain.filter((item, at) =>
        waits(item.kind, at === 0 ? decision : 'none', kinds.slice(at + 1))
      )
      const listed = open.map((item) => item.id)
      const recorded = chain.filter((item) => item.kind !== 'lost').map((item) => item.id)
      const followed = chain.slice(0, -1).map((item) => item.id)
      const marks = recorded.map((id) => followed.includes(id) && listed.includes(id))
      expect(await world.waiting()).toEqual(listed)
      expect(await boardMarks(world, recorded)).toEqual(marks)

      const latest = chain.at(-1)!
      // A follow-up still running takes mail instead: there is nothing to check, and its rows stay.
      if (latest.kind === 'unseen') {
        return
      }
      const newest = open.toReversed()
      const target = newest.find((item) => item.kind === 'review') ?? newest[0]
      const asked = newest[0]?.kind === 'reply' && target !== newest[0] ? newest[0] : null
      const ask = { dispatchId: latest.id, sender: 'agent' } as const
      const stated = checkFollowUpReview(db, { ...ask, review: 'accepted' })
      expect(stated).toMatchObject(
        target
          ? { ok: true, plan: { dispatchId: target.id } }
          : { ok: false, code: 'review_not_applicable' }
      )
      expect(stated.ok ? stated.plan?.question?.dispatchId : undefined).toBe(asked?.id)
      expect(checkFollowUpReview(db, ask).ok).toBe(target?.kind !== 'review')
      if (target && asked) {
        expectEachSender(world, {
          latest: latest.id,
          result: target.id,
          question: asked.id,
          other: latest.id === asked.id ? 'ctx_elsewhere' : latest.id
        })
      }

      // The retired Run takes its rows, decisions and acceptances; the records say the same.
      await archiveSettledDispatchOutcomes(db, store)
      db.db.exec(
        'DELETE FROM dispatch_contexts; DELETE FROM dispatch_review_decisions; DELETE FROM dispatch_acceptances'
      )
      expect(await world.waiting()).toEqual(listed)
      expect(await boardMarks(world, recorded)).toEqual(marks)
    } finally {
      await world.dispose()
    }
  }
)
