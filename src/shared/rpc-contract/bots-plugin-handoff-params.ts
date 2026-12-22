import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** `bots.pluginHandoff`: a plugin host starts a new chat on a bot with one handoff. The sender is
 *  never a param: Orca names it from the calling plugin. */
export const BotPluginHandoff = lazyZodSchema(() =>
  z.strictObject({
    /** The bot's name (any case) or id. */
    bot: z.string().min(1).max(256),
    subject: z.string().min(1).max(512),
    body: z.string().min(1).max(65_536)
  })
)
