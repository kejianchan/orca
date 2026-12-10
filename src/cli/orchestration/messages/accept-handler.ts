import type { CommandHandler } from '../../dispatch/dispatch'
import { getRequiredStringFlag } from '../../arguments/flags'
import { readTextOrFileFlag } from '../../arguments/command-body-input'
import { RuntimeClientError } from '../../runtime/connection/types'
import { ORCHESTRATION_ACCEPT_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { SessionRelationAcceptance } from '../../../shared/session-relations/session-relation-types'
import { resolveOrchestrationTerminalHandle } from '../identity/terminal-identity'
import { printOrchestrationResult } from '../agent-view'

export type AcceptReceiptView = {
  dispatchId: string
  acceptance: SessionRelationAcceptance | null
  undone: boolean
  duplicate: boolean
}

/** One line per receipt: what was recorded, kept, or removed. */
export function formatAcceptReceipt(receipt: AcceptReceiptView): string {
  const { dispatchId, acceptance } = receipt
  if (receipt.undone) {
    return receipt.duplicate
      ? `Dispatch ${dispatchId} had no acceptance to remove; nothing changed.`
      : `Removed the acceptance of Dispatch ${dispatchId}; the board shows it waiting on the user again.`
  }
  if (!acceptance) {
    return `Dispatch ${dispatchId}: nothing changed.`
  }
  const what = acceptance.kind === 'accepted' ? 'accepted' : 'answered'
  const at = new Date(acceptance.at).toISOString()
  const note = acceptance.note ? ` Note: ${acceptance.note}` : ''
  return receipt.duplicate
    ? `Dispatch ${dispatchId} was already recorded as ${what} at ${at} by ${acceptance.by}; kept that record.${note}`
    : `Recorded Dispatch ${dispatchId} as ${what} (it waited on ${acceptance.awaiting}) at ${at} by ${acceptance.by}. The worker was not woken.${note}`
}

export const ORCHESTRATION_ACCEPT_HANDLER: Record<string, CommandHandler> = {
  'orchestration accept': async ({ flags, client, cwd, json }) => {
    const status = await client.call<RuntimeStatus>('status.get')
    if (!status.result.capabilities?.includes(ORCHESTRATION_ACCEPT_RUNTIME_CAPABILITY)) {
      throw new RuntimeClientError(
        'unsupported_capability',
        "This Orca doesn't support orchestration accept yet. Update Orca, or mark the dispatch on the Orchestration Board."
      )
    }
    const from = await resolveOrchestrationTerminalHandle(flags, cwd, client, 'from')
    const note = flags.has('note') ? await readTextOrFileFlag(flags, cwd, 'note', false) : undefined
    const result = await client.call<AcceptReceiptView>('orchestration.accept', {
      dispatch: getRequiredStringFlag(flags, 'dispatch'),
      ...(note ? { note } : {}),
      ...(flags.has('undo') ? { undo: true } : {}),
      ...(from ? { from } : {})
    })
    printOrchestrationResult(result, json, {
      fields: (value) => ({
        dispatchId: value.dispatchId,
        kind: value.acceptance?.kind,
        awaiting: value.acceptance?.awaiting,
        acceptedAt: value.acceptance ? new Date(value.acceptance.at).toISOString() : undefined,
        acceptedBy: value.acceptance?.by,
        note: value.acceptance?.note,
        undone: value.undone || undefined,
        duplicate: value.duplicate || undefined
      }),
      text: (_fields, value) => formatAcceptReceipt(value)
    })
  }
}
