import {
  unacceptedLinkedDispatches,
  type UnacceptedDispatch
} from '../../../session-relations/session-relation-unaccepted'
import { formatAcceptNext } from '../../../../shared/orchestration/mailbox/orchestration-report-follow-up'
import type { RpcContext } from '../core'

/**
 * Closing an item done does not accept its workers' results: the item is the bot's, the acceptance the user's. Lists
 * the linked dispatches still waiting on review or a reply so the receipt can name the accept step. Best-effort.
 */
export async function linkedUnaccepted(
  context: RpcContext,
  itemUid: string
): Promise<UnacceptedDispatch[]> {
  try {
    const links = await context.runtime.parts.bots.botItems.store().links(itemUid)
    const dispatchIds = links.filter((link) => link.kind === 'dispatch').map((link) => link.ref)
    if (dispatchIds.length === 0) {
      return []
    }
    return unacceptedLinkedDispatches(
      context.runtime.parts.orchestration.getOrchestrationDb(),
      dispatchIds
    )
  } catch (error) {
    console.warn('[bots] could not read linked dispatch acceptance:', error)
    return []
  }
}

/** The close result, naming the accept step when linked dispatches still wait on the user. */
export function withUnacceptedDispatches<T extends object>(
  result: T,
  unaccepted: UnacceptedDispatch[]
): T | (T & { unacceptedDispatches: UnacceptedDispatch[]; next: string }) {
  return unaccepted.length > 0
    ? {
        ...result,
        unacceptedDispatches: unaccepted,
        next: unaccepted
          .map((entry) => formatAcceptNext(entry.dispatchId, entry.awaiting))
          .join(' ')
      }
    : result
}
