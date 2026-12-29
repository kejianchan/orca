import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import type { OrchestrationAccessRuleInput } from '../access/orchestration-method-access'
import { AcceptParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import type { z } from 'zod'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { botOfCaller } from '../../../../../bots/access/bot-of-caller'
import {
  acceptSessionRelationDispatch,
  MAX_ACCEPT_NOTE_LENGTH
} from '../../../../../session-relations/session-relation-accept'
import { getSessionRelationStore } from '../../../../../session-relations/session-relation-store'
import { getAppEnvironment } from '../../../../../../shared/app-lifecycle/app-environment'
import type {
  SessionRelationAcceptance,
  SessionRelationAcceptBlock
} from '../../../../../../shared/session-relations/session-relation-types'
import { formatReportFollowUpCommand } from '../../../../../../shared/orchestration/mailbox/orchestration-report-follow-up'

export type AcceptGrant = { by: string }

/**
 * Any of the owner's agents may record the user's acceptance: the owner's own terminal or agent, or any bot's chat.
 * Refused for a paired Orca, which coordinates only its own Run here, and for the dispatch's own worker, which must
 * not accept its own work.
 */
export function acceptAccess({
  params,
  ctx,
  caller
}: OrchestrationAccessRuleInput<z.infer<typeof AcceptParams>>): AcceptGrant {
  const session = ctx.orchestrationCaller
  if (session?.kind === 'peer') {
    throw new OrchestrationError(
      'forbidden',
      'A paired Orca cannot record acceptance here; ask the user on this computer.',
      { effectsApplied: false }
    )
  }
  const db = ctx.runtime.parts.orchestration.getOrchestrationDb()
  const dispatch = db.dispatches.getDispatchContextById(params.dispatch)
  const callerSession = session?.orcaSessionId ?? null
  const ownWorker =
    dispatch !== undefined &&
    ((callerSession !== null && dispatch.assignee_orca_session_id === callerSession) ||
      (caller !== undefined && dispatch.assignee_handle === caller))
  if (ownWorker) {
    throw new OrchestrationError(
      'forbidden',
      `Dispatch ${params.dispatch} is your own work, so you cannot accept it; the user or a coordinator records acceptance.`,
      { effectsApplied: false }
    )
  }
  const bot = botOfCaller(ctx.runtime, session?.sessionId, ctx.pairedDeviceId)
  return { by: bot ? `bot:${bot.name}` : (session?.address ?? caller ?? 'owner') }
}

function refusal(dispatchId: string, reason: SessionRelationAcceptBlock): OrchestrationError {
  const send = formatReportFollowUpCommand({ kind: 'send', dispatchId, active: false })
  switch (reason) {
    case 'pending':
    case 'running':
    case 'question':
      return new OrchestrationError(
        'dispatch_active',
        `Dispatch ${dispatchId} is still running, so there is nothing to accept yet. Wait for its worker_done; answer an open question with orca orchestration reply --id <message_id>.`,
        { effectsApplied: false, reason }
      )
    case 'not_awaiting':
      return new OrchestrationError(
        'not_awaiting',
        `Dispatch ${dispatchId} finished without waiting on the user (no --awaiting review|reply), so there is nothing to accept.`,
        { effectsApplied: false, reason }
      )
    case 'failed':
      return new OrchestrationError(
        'not_awaiting',
        `Dispatch ${dispatchId} failed or was stopped, so it cannot be accepted. To retry it: orca orchestration worker-start --retry-of ${dispatchId} --spec '...'; to give its worker more work: ${send}.`,
        { effectsApplied: false, reason }
      )
    case 'remote':
      return new OrchestrationError(
        'unsupported_remote_dispatch',
        `Dispatch ${dispatchId} runs on a paired server; accepting it there is not supported yet.`,
        { effectsApplied: false, reason }
      )
    case 'unknown':
      return new OrchestrationError(
        'dispatch_not_found',
        `Dispatch ${dispatchId} was not found here, neither as a live Dispatch nor in the kept dispatch records.`,
        { effectsApplied: false, reason }
      )
  }
}

export type AcceptReceipt = {
  dispatchId: string
  /** Null after an undo. */
  acceptance: SessionRelationAcceptance | null
  undone: boolean
  duplicate: boolean
}

export const ORCHESTRATION_ACCEPT_METHOD = defineOrchestrationMethod({
  name: 'orchestration.accept',
  permission: 'workspace',
  share: 'not-shared',
  callers: { phone: 'refused', teammate: 'refused' },
  params: AcceptParams,
  access: {
    kind: 'writes',
    caller: 'from',
    targets: { dispatch: 'dispatch' },
    rule: acceptAccess
  },
  handler: async (params, { runtime }, grant): Promise<AcceptReceipt> => {
    if (params.note !== undefined && params.note.length > MAX_ACCEPT_NOTE_LENGTH) {
      throw new OrchestrationError(
        'invalid_argument',
        `--note is limited to ${MAX_ACCEPT_NOTE_LENGTH} characters.`,
        { effectsApplied: false }
      )
    }
    const undo = params.undo === true
    const result = await acceptSessionRelationDispatch(
      runtime.parts.orchestration.getOrchestrationDb(),
      getSessionRelationStore(getAppEnvironment().getPath('userData')),
      {
        dispatchId: params.dispatch,
        accepted: !undo,
        ...(params.note ? { note: params.note } : {}),
        by: grant.by,
        source: 'cli'
      }
    )
    if (!result.ok) {
      throw refusal(params.dispatch, result.reason)
    }
    return {
      dispatchId: result.dispatchId,
      acceptance: result.acceptance ?? null,
      undone: undo,
      duplicate: result.duplicate
    }
  }
})
