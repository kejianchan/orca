// How a bot reads mail a plugin sent through its host (`bots.handoff`): who sent it, and that no one
// takes a reply, so the job reports back some other way.
import {
  isPluginSender,
  PLUGIN_SENDER_PREFIX
} from '../../shared/orchestration/mailbox/plugin-sender'

/** The plugin as the bot reads it: `plugin "Task Manager" (local.task-manager)`; null for other mail. */
export function pluginSenderLabel(
  record: { fromPluginName?: string },
  from: string
): string | null {
  return record.fromPluginName !== undefined && isPluginSender(from)
    ? `plugin ${JSON.stringify(record.fromPluginName)} (${from.slice(PLUGIN_SENDER_PREFIX.length)})`
    : null
}

/** The view's answer lines for a plugin's mail: a plugin takes no mail, so there is no command to
 *  answer with. */
export function pluginAnswerLines(from: string): Record<string, string> | null {
  return isPluginSender(from)
    ? {
        answer:
          'none: a plugin does not receive replies, and `orca orchestration reply` to it is refused. Report with the command in the message body, or say it in this chat, which your owner reads.',
        answerAppears: 'this chat, where your owner reads it; nothing reaches the plugin by mail'
      }
    : null
}
