import { isRuntimeCompatBlockError } from '@/runtime/rpc/compatibility/runtime-protocol-compat'
import { sessionOpenDeps } from '@/lib/agent-session/open/session-open-deps'
import {
  openDesktopStructuredSession,
  type StructuredSessionOpenFeedback
} from './activate-ai-vault-structured-session'
import {
  focusTerminal,
  showLookupFailure,
  type LookupFailure,
  type UnopenedReason
} from './open-located-agent-message-sender'
import { pairedServerTerminalFeedback, terminalEnvironmentId } from './paired-server-open'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

type TerminalFocusFeedback = Parameters<typeof focusTerminal>[2]

/** Opens an orchestration party by address on its host; a terminal worker Orca closed reopens there.
 *  `unopened` tells a replaced or failed open from one that found nothing. */
export async function openOrchestrationDispatch(
  address: string,
  label: string,
  host: RuntimeClientTarget,
  feedback?: {
    open?: StructuredSessionOpenFeedback
    terminal?: TerminalFocusFeedback
    unopened?: (why: UnopenedReason) => void
  },
  pairedServer?: string,
  signal?: AbortSignal
): Promise<boolean> {
  const terminal = feedback?.terminal ?? {
    lookupFailure: (failure: LookupFailure) => showLookupFailure(failure, label, feedback?.open)
  }
  try {
    const result = await openDesktopStructuredSession(
      {
        kind: 'sender',
        party: { address, terminalHandle: null, orcaSessionId: null },
        messageIds: [],
        displayName: label
      },
      {
        target: host,
        pairedServer,
        deps: sessionOpenDeps(signal),
        feedback: feedback?.open,
        retry: () => openOrchestrationDispatch(address, label, host, feedback, pairedServer)
      }
    )
    if (signal?.aborted) {
      return false
    }
    if (result.kind === 'terminal') {
      // An agent known to have ended says how it ended, wherever its exited terminal ran.
      const ended = feedback?.open?.ended
      const onServer = ended
        ? { ...terminal, gone: () => ended(label) }
        : pairedServerTerminalFeedback(terminal, host, result, label)
      return await focusTerminal(
        result.handle,
        terminalEnvironmentId(host, result),
        feedback?.unopened ? { ...onServer, unopened: feedback.unopened } : onServer,
        signal
      )
    }
    if (result.kind === 'superseded') {
      feedback?.unopened?.('superseded')
    } else if (
      result.kind === 'failed' &&
      (result.failure.reason === 'unreachable' || result.failure.reason === 'unsupported')
    ) {
      feedback?.unopened?.('failed')
    }
    return result.kind === 'opened'
  } catch (error) {
    showLookupFailure(
      isRuntimeCompatBlockError(error) ? 'update' : 'unreachable',
      label,
      feedback?.open
    )
    feedback?.unopened?.('failed')
    return false
  }
}
