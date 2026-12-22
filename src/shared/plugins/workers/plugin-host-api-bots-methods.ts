import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isPluginPlainLine } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Host API 1.11: starting a new chat on one of the person's bots with a handoff. */

export const PLUGIN_BOT_HANDOFF_BODY_MAX = 65_536
export const PLUGIN_BOT_HANDOFF_TITLE_MAX = 512

const botHandoffParams = lazyZodSchema(() =>
  z.strictObject({
    /** The bot's name (any case) or id, as `orca bot list` gives them. */
    bot: z.string().min(1).max(256).refine(isPluginPlainLine, 'bot must be plain text'),
    /** The new chat's title, and the message's subject. */
    title: z
      .string()
      .min(1)
      .max(PLUGIN_BOT_HANDOFF_TITLE_MAX)
      .refine(isPluginPlainLine, 'title must be one line of plain text'),
    /** What the bot is asked to do. */
    body: z.string().min(1).max(PLUGIN_BOT_HANDOFF_BODY_MAX)
  })
)

/** Why nothing was sent: `bot-not-found`, no bot has that name or id; `bot-paused`, the bot is
 *  paused; `bots-disabled`, the person turned bots off on this computer. */
const botHandoffReason = lazyZodSchema(() =>
  z.enum(['bot-not-found', 'bot-paused', 'bots-disabled'])
)
const botHandoffResult = lazyZodSchema(() =>
  z.object({
    /** True when the bot has the handoff in a new chat of its own. */
    sent: z.boolean(),
    /** The new chat's id, as `orca bot chats` lists it; with `sent`. */
    chatId: z.string().max(128).optional(),
    /** The stored message's id; with `sent`. */
    messageId: z.string().max(128).optional(),
    /** Without `sent`: why. */
    reason: botHandoffReason.optional(),
    /** Without `sent`: Orca's own words for it, for a log, not for the person. */
    message: z.string().max(2048).optional()
  })
)

export const PLUGIN_BOTS_API = {
  'bots.handoff': spec({
    summary:
      "Starts a new chat on one of the bots with `body` as a handoff, sent as this plugin (sender `plugin:<plugin key>`, named by Orca, never by a param): the bot reads which plugin sent it and is not shown as the person's own instruction. A plugin receives no mail, so the message offers no reply: it says the plugin takes no replies, a bot that replies anyway is refused with a plain explanation (nothing is stored or mailed to anyone), and the request ending unanswered tells no one. Put how the work reports back (a command, a file) in `body`. Answers `{ sent: false, reason }` when the bot is missing, paused or bots are off; other failures reject.",
    since: 11,
    scope: 'any-workspace',
    capability: 'bots:handoff',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: botHandoffParams,
    result: botHandoffResult
  })
}
