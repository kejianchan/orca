/** Mail sent by a plugin through its host (`bots.handoff`): the sender is `plugin:<plugin key>`,
 *  set by Orca from the calling plugin. Nothing else may declare it, and a plugin receives no mail,
 *  so no reply or `[Reply:]` hint is offered for it. */
export const PLUGIN_SENDER_PREFIX = 'plugin:'

export function pluginSenderAddress(pluginKey: string): string {
  return `${PLUGIN_SENDER_PREFIX}${pluginKey}`
}

export function isPluginSender(from: string | undefined): boolean {
  return from?.toLowerCase().startsWith(PLUGIN_SENDER_PREFIX) === true
}

/** Where a bot's reply to a plugin's mail ends: said in the refusal the bot reads. */
export function pluginRepliesRefusal(from: string): string {
  return `${from} is a plugin, and a plugin does not receive replies, so no reply was sent. Report progress with the command the message names, or say it in this chat, which your owner reads.`
}
