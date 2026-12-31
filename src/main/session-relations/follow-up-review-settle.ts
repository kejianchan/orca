// Records what a follow-up said once it has started: on the delivery it speaks about, and beside it on a newer
// question of the same chain. The two records stand or fail on their own.
import { errorMessage } from '#shared/errors/error-message'
import type { FollowUpReviewReceipt } from '#shared/session-relations/dispatch-review-types'
import type { SessionRelationAwaiting } from '#shared/session-relations/session-relation-types'
import {
  readOwnerMark,
  recordReviewDecision
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import type { FollowUpReviewPlan, ReviewDecision } from './follow-up-review'
import { acceptSessionRelationDispatch } from './session-relation-accept'
import { readDispatchRows, type DbHandle } from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

export type ReviewedFollowUp = {
  followUpDispatchId: string
  followUpTitle: string
  by: string
  /** The chat that sent the follow-up, where the record is also shown. */
  chatSessionId?: string
  /** `readOwnerMark` of the delivery, and of the question, as they were when the follow-up was sent. */
  ownerMark?: number
  questionOwnerMark?: number
}

type Outcome = {
  recorded: FollowUpReviewReceipt['recorded']
  error?: string
  ownerActed?: true
}

export type SettledFollowUpReview = Outcome & {
  question?: {
    dispatchId: string
    recorded: 'answered' | 'undecided' | null
    error?: string
    ownerActed?: true
  }
}

/** Loaded on call to keep the chat host out of this rule; a row that cannot be written costs only the row. */
async function showChangesRequested(
  db: DbHandle,
  store: SessionRelationStore,
  dispatchId: string,
  at: number
): Promise<void> {
  try {
    const { noteChangesRequested } = await import('./review-chat-lines')
    await noteChangesRequested(db, store, dispatchId, at)
  } catch (error) {
    console.warn('[session-relations] could not show requested changes in their chat:', error)
  }
}

async function settleDelivery(
  db: DbHandle,
  store: SessionRelationStore,
  delivery: { dispatchId: string; awaiting: SessionRelationAwaiting; decision: ReviewDecision },
  followUp: ReviewedFollowUp,
  ownerMark: number | undefined,
  now: number
): Promise<Outcome> {
  const { dispatchId, awaiting, decision } = delivery
  try {
    if (ownerMark !== undefined && readOwnerMark(db, dispatchId) !== ownerMark) {
      return {
        recorded: null,
        ownerActed: true,
        error:
          'Your owner recorded or undid this delivery after the follow-up was sent, so it was left as they have it.'
      }
    }
    if (decision === 'undecided' || (decision === 'changes' && awaiting === 'review')) {
      const row = readDispatchRows(db, [dispatchId]).get(dispatchId)
      if (!row) {
        return { recorded: null, error: `Dispatch ${dispatchId} was not found.` }
      }
      recordReviewDecision(db, dispatchId, row.run_id, decision, now)
      await store.setReviewDecisions([{ dispatchId, reviewDecision: decision }])
      if (decision === 'changes') {
        await showChangesRequested(db, store, dispatchId, now)
      }
      return { recorded: decision }
    }
    const note =
      awaiting === 'review'
        ? `随续派「${followUp.followUpTitle}」记录`
        : `随续派「${followUp.followUpTitle}」自动记录`
    const result = await acceptSessionRelationDispatch(
      db,
      store,
      {
        dispatchId,
        accepted: true,
        note,
        by: followUp.by,
        source: 'cli',
        ...(followUp.chatSessionId
          ? { chat: { sessionId: followUp.chatSessionId, agent: true } }
          : {})
      },
      now
    )
    if (!result.ok) {
      return { recorded: null, error: `It could not be recorded (${result.reason}).` }
    }
    // Someone else's record stays as it is.
    return result.duplicate ? { recorded: null } : { recorded: result.acceptance?.kind ?? null }
  } catch (error) {
    return { recorded: null, error: errorMessage(error) }
  }
}

/** After the follow-up started. A failed record never throws: the follow-up stands. */
export async function settleFollowUpReview(
  db: DbHandle,
  store: SessionRelationStore,
  plan: FollowUpReviewPlan,
  followUp: ReviewedFollowUp,
  now: number = Date.now()
): Promise<SettledFollowUpReview> {
  if (!plan) {
    return { recorded: null }
  }
  const settled = await settleDelivery(db, store, plan, followUp, followUp.ownerMark, now)
  if (!plan.question) {
    return settled
  }
  const { dispatchId } = plan.question
  const { recorded, ...rest } = await settleDelivery(
    db,
    store,
    { ...plan.question, awaiting: 'reply' },
    followUp,
    followUp.questionOwnerMark,
    now
  )
  return {
    ...settled,
    question: {
      dispatchId,
      ...rest,
      recorded: recorded === 'answered' || recorded === 'undecided' ? recorded : null
    }
  }
}
