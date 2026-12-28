import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import {
  assertDispatchMailboxDeliverable,
  resolveRunBoundDispatchRecipient,
  type SendRecipientWarning
} from './recipient-routing'
import {
  assertFollowUpForItem,
  startWorkerFollowUp,
  type FollowUpContext,
  type WorkerFollowUpOutcome,
  type WorkerFollowUpPlan
} from './worker-follow-up'
import { passHeldWorkerMail } from './settled-worker-follow-through'
import {
  reviewNotRecordedWarning,
  withFollowUpReview,
  type PreparedFollowUpReview
} from './follow-up-review-send'

export type ResolvedDispatchSendTarget =
  | { kind: 'started'; receipt: Record<string, unknown> }
  | { kind: 'deliver'; dispatchId: string; warnings?: SendRecipientWarning[] }

/** Resolves a local `dispatch:<id>` send: starts a follow-up for a finished worker, or returns the
 *  active Dispatch synchronously so the caller checks deliverability and inserts without awaiting. */
export function resolveLocalDispatchSendTarget(args: {
  ctx: FollowUpContext
  runtime: OrcaRuntimeService
  db: OrchestrationDb
  addressedDispatchId: string
  from: string
  params: { subject: string; body?: string; forQuestion?: string }
  forItem: string | undefined
  planFollowUp: (dispatchId: string) => WorkerFollowUpPlan | undefined
  /** What `--review` planned for this follow-up, recorded once it starts. */
  review: PreparedFollowUpReview | null
}): ResolvedDispatchSendTarget | Promise<ResolvedDispatchSendTarget> {
  const { ctx, runtime, db, from, params, forItem, addressedDispatchId } = args
  const plan = args.planFollowUp(addressedDispatchId)
  assertFollowUpForItem(forItem, plan?.kind === 'start')
  // Only a settled worker awaits; mail to a working one stays synchronous until it is inserted.
  if (plan?.kind === 'start') {
    const { review } = args
    return finishStartedFollowUp(
      runtime,
      db,
      forItem,
      startWorkerFollowUp({
        ctx,
        db,
        plan,
        from,
        message: params,
        forItem,
        forQuestion: params.forQuestion
      }),
      review ? { ctx, prepared: review, title: params.subject } : null
    )
  }
  return { kind: 'deliver', dispatchId: plan?.dispatchId ?? addressedDispatchId }
}

/** Validates an active local Dispatch mailbox and resolves any nested-coordinator Run redirect. */
export function resolveDeliverableLocalDispatch(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string,
  explicitRunId?: string
): { to: string; runId?: string; warning?: SendRecipientWarning } {
  assertDispatchMailboxDeliverable(runtime, db, dispatchId)
  const runBound = resolveRunBoundDispatchRecipient(runtime, db, dispatchId, explicitRunId)
  return runBound
    ? { to: runBound.to, runId: runBound.runId, warning: runBound.warning }
    : { to: `dispatch:${dispatchId}` }
}

async function finishStartedFollowUp(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  forItem: string | undefined,
  pending: Promise<WorkerFollowUpOutcome>,
  review: { ctx: FollowUpContext; prepared: PreparedFollowUpReview; title: string } | null
): Promise<ResolvedDispatchSendTarget> {
  const followUp = await pending
  assertFollowUpForItem(forItem, followUp.kind === 'started')
  // The mail started the worker's next turn itself, so nothing holds it; `next` stays last.
  if (followUp.kind === 'started') {
    if (typeof followUp.receipt.dispatchId === 'string') {
      passHeldWorkerMail(runtime, db, followUp.receipt.dispatchId)
    }
    const receipt = review
      ? await withFollowUpReview(review.ctx, review.prepared, followUp.receipt, review.title)
      : followUp.receipt
    return { kind: 'started', receipt }
  }
  return {
    kind: 'deliver',
    dispatchId: followUp.dispatchId,
    ...(review ? { warnings: [reviewNotRecordedWarning(review.prepared)] } : {})
  }
}
