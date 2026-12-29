// `send --review`: the check before a follow-up is started and the record after it, for a sender's own send and
// for Orca's resend of unread mail.
import { isDispatchMutationMessageType } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import type {
  DispatchReviewDecision,
  FollowUpReviewReceipt
} from '../../../../../../shared/session-relations/dispatch-review-types'
import { getAppEnvironment } from '../../../../../../shared/app-lifecycle/app-environment'
import { readOwnerMark } from '../../../../orchestration/db/dispatch-acceptance/dispatch-review-store'
import { botOfCaller } from '../../../../../bots/access/bot-of-caller'
import {
  checkFollowUpReview,
  reviewNotApplicable,
  type FollowUpReviewPlan,
  type FollowUpSender
} from '../../../../../session-relations/follow-up-review'
import {
  settleFollowUpReview,
  type SettledFollowUpReview
} from '../../../../../session-relations/follow-up-review-settle'
import {
  deferFollowUpReview,
  recordDeferredFollowUpReview
} from '../../../../../session-relations/deferred-follow-up-review'
import { getSessionRelationStore } from '../../../../../session-relations/session-relation-store'
import { notifyChatReviewsChanged } from '../../../../../session-relations/chat-reviews'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { MessageType } from '../../../../orchestration/db/orchestration-records'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { typedByOf } from '../../../callers/rpc-caller-typed-by'
import type { RpcContext } from '../../../core'
import { afterWorkerStartWait } from '../worker/start/readiness/worker-start-waits'
import type { SendRecipientWarning } from './send-recipient-warning'
import { planWorkerFollowUp } from './worker-follow-up'

export type PreparedFollowUpReview = {
  plan: NonNullable<FollowUpReviewPlan>
  sender: FollowUpSender
  /** The owner's records and undos on the delivery before the send went out. */
  ownerMark: number
  questionOwnerMark?: number
}

type ReviewParams = {
  review?: DispatchReviewDecision
  type?: MessageType
  delivery?: 'queue' | 'immediate'
  interrupt?: boolean
}

/** A person typing in Orca states no `--review`; an agent's CLI does. */
function senderOf(ctx: RpcContext): FollowUpSender {
  const typedBy = ctx.orchestrationCaller ? undefined : typedByOf(ctx)
  return typedBy && typedBy.by !== 'agent' ? 'person' : 'agent'
}

/** Before anything is sent: throws when this send must not go out as it stands. */
export function prepareFollowUpReview(
  ctx: RpcContext,
  params: ReviewParams,
  to: string
): PreparedFollowUpReview | null {
  const { review } = params
  if (isDispatchMutationMessageType(params.type) && !review) {
    return null
  }
  const db = ctx.runtime.parts.orchestration.getOrchestrationDb()
  const dispatchId = to.startsWith('dispatch:') ? to.slice('dispatch:'.length) : undefined
  const followUp =
    dispatchId && params.delivery !== 'immediate'
      ? planWorkerFollowUp(db, dispatchId, params)
      : undefined
  if (followUp?.kind !== 'start') {
    if (review) {
      throw new OrchestrationError('review_not_applicable', reviewNotApplicable(dispatchId ?? to), {
        effectsApplied: false
      })
    }
    return null
  }
  const sender = senderOf(ctx)
  const checked = checkFollowUpReview(db, {
    dispatchId: followUp.latest.id,
    ...(dispatchId ? { addressed: dispatchId } : {}),
    ...(review ? { review } : {}),
    sender
  })
  if (!checked.ok) {
    throw new OrchestrationError(checked.code, checked.message, { effectsApplied: false })
  }
  const { plan } = checked
  return plan ? prepared(db, plan, sender) : null
}

function prepared(
  db: OrchestrationDb,
  plan: NonNullable<FollowUpReviewPlan>,
  sender: FollowUpSender
): PreparedFollowUpReview {
  const { question } = plan
  return {
    plan,
    sender,
    ownerMark: readOwnerMark(db, plan.dispatchId),
    ...(question ? { questionOwnerMark: readOwnerMark(db, question.dispatchId) } : {})
  }
}

/** Orca's resend of unread mail never records an acceptance: it counts as not decided yet. */
export function prepareResendReview(
  db: OrchestrationDb,
  dispatchId: string
): PreparedFollowUpReview | null {
  const checked = checkFollowUpReview(db, { dispatchId, sender: 'orca' })
  return checked.ok && checked.plan ? prepared(db, checked.plan, 'orca') : null
}

function recorderOf(ctx: Partial<RpcContext> & Pick<RpcContext, 'runtime'>): string {
  const session = sessionCallerOf(ctx.orchestrationCaller)
  const bot = botOfCaller(ctx.runtime, session?.sessionId, ctx.pairedDeviceId)
  return bot ? `bot:${bot.name}` : (session?.address ?? 'owner')
}

/** After a follow-up started: records what `prepared` planned, or says why it could not. */
export async function recordFollowUpReview(
  ctx: Partial<RpcContext> & Pick<RpcContext, 'runtime'>,
  prepared: PreparedFollowUpReview,
  followUp: { receipt: Record<string, unknown>; title: string }
): Promise<FollowUpReviewReceipt | null> {
  const { runtime } = ctx
  const { plan, sender } = prepared
  const followUpDispatchId = followUp.receipt.dispatchId
  const state = followUp.receipt.state
  // A start that failed records nothing: the delivery keeps waiting.
  if (typeof followUpDispatchId !== 'string' || state === 'failed') {
    return null
  }
  const db = runtime.parts.orchestration.getOrchestrationDb()
  const chatSessionId = sessionCallerOf(ctx.orchestrationCaller)?.sessionId
  // The follow-up already exists: nothing here may turn that into a failed send.
  try {
    const store = getSessionRelationStore(getAppEnvironment().getPath('userData'))
    const chosen = {
      followUpDispatchId,
      followUpTitle: followUp.title,
      ownerMark: prepared.ownerMark,
      ...(prepared.questionOwnerMark === undefined
        ? {}
        : { questionOwnerMark: prepared.questionOwnerMark }),
      by: sender === 'person' ? 'owner' : recorderOf(ctx),
      ...(chatSessionId ? { chatSessionId } : {})
    }
    if (state === 'ready') {
      const settled = await settleFollowUpReview(db, store, plan, chosen)
      notifyChatReviewsChanged()
      return receiptOf(plan, settled)
    }
    // Not confirmed yet: kept until a report, a seen turn or the end of the start wait shows it started.
    deferFollowUpReview(db, plan, chosen)
    notifyChatReviewsChanged()
    if (state === 'starting') {
      afterWorkerStartWait(followUpDispatchId, 'follow-up-review', () => {
        const worker = db.workerDispatches.getWorkerDispatch(followUpDispatchId)?.state
        if (worker === 'ready' || worker === 'succeeded') {
          void recordDeferredFollowUpReview(db, store, followUpDispatchId).catch(
            (error: unknown) => {
              console.warn('[orchestration] a follow-up review was not recorded', error)
            }
          )
        }
      })
    }
    // Nothing to record by hand: a record now would stand even if the start then failed.
    const waiting = {
      recorded: null,
      error: 'The follow-up has not confirmed that it started; Orca records this once it does.'
    }
    return {
      dispatchId: plan.dispatchId,
      ...waiting,
      ...(plan.question
        ? { question: { dispatchId: plan.question.dispatchId, ...waiting }, note: BOTH_WAITING }
        : {})
    }
  } catch (error) {
    const failed = { recorded: null, error: error instanceof Error ? error.message : String(error) }
    return receiptOf(plan, {
      ...failed,
      ...(plan.question ? { question: { dispatchId: plan.question.dispatchId, ...failed } } : {})
    })
  }
}

const BOTH_WAITING =
  'Two dispatches of this chain were waiting: this records only the one this follow-up was sent to, and the other keeps waiting.'

type RecordedDelivery = Omit<FollowUpReviewReceipt, 'question' | 'note'>

function deliveryReceipt(
  delivery: { dispatchId: string; awaiting: 'review' | 'reply'; decision: DispatchReviewDecision },
  outcome: Pick<RecordedDelivery, 'recorded' | 'error'> & { ownerActed?: true }
): RecordedDelivery {
  // What the owner did stands: there is nothing left to record by hand.
  const { ownerActed, recorded, error } = outcome
  const { dispatchId, awaiting, decision } = delivery
  const accept = `orca orchestration accept --dispatch ${dispatchId}`
  const acceptanceMeant =
    decision === 'accepted' || (decision === 'changes' && awaiting === 'reply')
  return {
    dispatchId,
    recorded,
    ...(error ? { error } : {}),
    ...(recorded === 'accepted' || recorded === 'answered'
      ? { undoCommand: `${accept} --undo` }
      : {}),
    ...(error && acceptanceMeant && !ownerActed ? { recordCommand: accept } : {})
  }
}

/** Each delivery spoken about, with its own commands. */
function receiptOf(
  plan: NonNullable<FollowUpReviewPlan>,
  settled: SettledFollowUpReview
): FollowUpReviewReceipt {
  const { question } = settled
  return {
    ...deliveryReceipt(plan, settled),
    ...(plan.question && question
      ? {
          question: deliveryReceipt({ ...plan.question, awaiting: 'reply' }, question),
          note: BOTH_WAITING
        }
      : {})
  }
}

export async function withFollowUpReview<R extends Record<string, unknown>>(
  ctx: Partial<RpcContext> & Pick<RpcContext, 'runtime'>,
  prepared: PreparedFollowUpReview,
  receipt: R,
  title: string
): Promise<R & { review?: FollowUpReviewReceipt }> {
  const review = await recordFollowUpReview(ctx, prepared, { receipt, title })
  return review ? { ...receipt, review } : receipt
}

/** Another send claimed the worker first, so this one became mail to that follow-up. */
export function reviewNotRecordedWarning(prepared: PreparedFollowUpReview): SendRecipientWarning {
  return {
    code: 'review_not_recorded',
    recipient: `dispatch:${prepared.plan.dispatchId}`,
    message: `Another message continued dispatch ${prepared.plan.dispatchId} first, so this one was sent to that follow-up and nothing was recorded.`
  }
}
