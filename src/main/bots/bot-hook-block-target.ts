import type { HookBlockBotTarget } from '../runtime/orchestration/workers/hook-blocks/hook-block-escalation'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../shared/agent-session/identity/orca-session-address'
import { botHome } from '../../shared/bots/chats/bot-home-of'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { botOfSession } from './chats/bot-session-tabs'

/** A bot's own chat that is not its owner's Home reports to the owner's Home; the Home itself reports to no one. */
export async function botHookBlockTarget(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<HookBlockBotTarget> {
  const bot = botOfSession(runtime.parts.bots.records, sessionId)
  if (!bot) {
    return null
  }
  const rootOf = createChatOrcaSessionIdResolver()
  const ownerHome = botHome(bot, 'owner')
  if (ownerHome && rootOf(ownerHome) === rootOf(sessionId)) {
    return 'is-owner-chat'
  }
  const { botHomeMailSession } = await import('./chats/bot-mail-chat')
  const home = await botHomeMailSession(runtime, bot, 'owner')
  const root = rootOf(home)
  if (root === rootOf(sessionId)) {
    return 'is-owner-chat'
  }
  return isOrcaSessionId(root) ? { to: formatOrcaSessionAddress(root) } : null
}
