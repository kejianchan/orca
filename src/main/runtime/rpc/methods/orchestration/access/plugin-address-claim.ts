import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { isPluginSender } from '../../../../../../shared/orchestration/mailbox/plugin-sender'

/** Only the in-process plugin host speaks as `plugin:<key>` (`bots.handoff`), so no orchestration
 *  caller (a terminal, the CLI, a script) may declare it as its handle. */
export function refusePluginAddressClaim(declared: string | undefined): void {
  if (isPluginSender(declared)) {
    throw new OrchestrationError(
      'forbidden',
      `${declared} is a plugin's sender address, and only that plugin's host can send as it. No effects were applied.`,
      { effectsApplied: false }
    )
  }
}
