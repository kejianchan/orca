// `bots.pluginHandoff`: a plugin's host starts a new chat on one of the owner's bots with one
// handoff. Reached only in process, by the plugin host (`bots.handoff`): the sender is the plugin,
// named by Orca from the call's plugin, never by a param, so no terminal, script or CLI call can send
// as one. The mail then goes the way `orca orchestration send --chat new --type handoff` goes.
import { BotPluginHandoff } from '../../../../shared/rpc-contract/bots-plugin-handoff-params'
import { defineMethod, notShared } from '../core'
import { OrchestrationError } from '../../orchestration/orchestration-error'
import { orchestrationCallerIdentity } from './orchestration/runs/run-scope'
import { sendToBot } from './orchestration/messaging/bot-request-send'
import { pluginSenderAddress } from '../../../../shared/orchestration/mailbox/plugin-sender'
import { parseOrcaSessionAddress } from '../../../../shared/agent-session/identity/orca-session-address'
import { botNotFound } from '../../../bots/requests/bot-request-policy'
import { botOfAddress } from '../../../../shared/bot-roster'

/** Refusals a plugin tells apart; any other failure is the host's. */
function refusalReason(
  code: string
): BotPluginHandoffResult extends infer R
  ? R extends { sent: false; reason: infer Reason }
    ? Reason | undefined
    : never
  : never {
  switch (code) {
    case 'bot_not_found':
      return 'bot-not-found'
    case 'bot_paused':
      return 'bot-paused'
    case 'bots_disabled':
      return 'bots-disabled'
    default:
      return undefined
  }
}

export type BotPluginHandoffResult =
  | { sent: true; chatId: string; messageId: string }
  | { sent: false; reason: 'bot-not-found' | 'bot-paused' | 'bots-disabled'; message: string }

export const BOT_PLUGIN_HANDOFF_METHOD = defineMethod({
  name: 'bots.pluginHandoff',
  ...notShared('workspace'),
  callers: { phone: 'refused', teammate: 'refused' },
  params: BotPluginHandoff,
  handler: async (params, context): Promise<BotPluginHandoffResult> => {
    const { plugin, runtime } = context
    if (!plugin) {
      throw new OrchestrationError(
        'forbidden',
        'bots.pluginHandoff is only for a plugin, through its host. Use `orca orchestration send --to bot:<name> --type handoff --chat new` instead.'
      )
    }
    plugin.assertActive?.()
    if (!runtime.parts.bots.records.enabled()) {
      return {
        sent: false,
        reason: 'bots-disabled',
        message: 'Bots are off on this computer.'
      }
    }
    const bots = runtime.parts.bots.records.list()
    const bot = botOfAddress(bots, params.bot)
    if (!bot) {
      return {
        sent: false,
        reason: 'bot-not-found',
        message: botNotFound(params.bot, bots).message
      }
    }
    const from = pluginSenderAddress(plugin.key)
    // A declared address that names no terminal or chat: the same identity a script's `--from` has.
    const sender = orchestrationCallerIdentity(runtime, {
      handle: from,
      session: undefined,
      paneKey: null
    })
    try {
      const sent = await sendToBot(context, {
        params: { subject: params.subject, body: params.body, type: 'handoff' },
        from,
        // By id: the name was matched above, so a rename in between cannot send elsewhere.
        to: `bot:${bot.id}`,
        sender,
        routing: { run: undefined },
        newChat: true,
        pluginName: plugin.name
      })
      const message = receiptMessage(sent?.receipt)
      const chatId = message ? parseOrcaSessionAddress(message.to_handle) : null
      if (!sent || !message || !chatId) {
        // A duplicate or a hand-over that did not store: nothing a plugin can use.
        throw new OrchestrationError('action_failed', 'The handoff was not stored.')
      }
      return { sent: true, chatId, messageId: message.id }
    } catch (error) {
      const reason = error instanceof OrchestrationError ? refusalReason(error.code) : undefined
      if (reason && error instanceof Error) {
        return { sent: false, reason, message: error.message }
      }
      throw error
    }
  }
})

function receiptMessage(receipt: unknown): { id: string; to_handle: string } | null {
  const message: unknown =
    typeof receipt === 'object' && receipt !== null && 'message' in receipt ? receipt.message : null
  if (typeof message !== 'object' || message === null) {
    return null
  }
  const id: unknown = 'id' in message ? message.id : null
  const to: unknown = 'to_handle' in message ? message.to_handle : null
  return typeof id === 'string' && typeof to === 'string' ? { id, to_handle: to } : null
}
