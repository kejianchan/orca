import type { OrchestrationEntryCaller } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'

/** A paired Orca's former worker may since have taken up local work; it is no longer its to reach. */
export function assertPeerStillOwnsRecipient(
  caller: OrchestrationEntryCaller | undefined,
  recipientRunId: string | undefined,
  to: string | undefined
): void {
  if (caller?.kind === 'peer' && recipientRunId !== caller.peerRun.run_id) {
    throw new OrchestrationError(
      'forbidden',
      `${to} now works outside the Run ${caller.peerRun.home_label} coordinates here. No effects were applied.`,
      { effectsApplied: false }
    )
  }
}
