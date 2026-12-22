import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { pluginHostEffect as effect } from './plugin-host-runtime-call'

const api = PLUGIN_HOST_API

const handoffAnswer = lazyZodSchema(() =>
  z.union([
    z.object({ sent: z.literal(true), chatId: z.string(), messageId: z.string() }),
    z.object({
      sent: z.literal(false),
      reason: z.enum(['bot-not-found', 'bot-paused', 'bots-disabled']),
      message: z.string()
    })
  ])
)

export const PLUGIN_BOTS_HANDLERS = {
  'bots.handoff': bind(api['bots.handoff'], async ({ bot, title, body }, ctx) => {
    // The sender is this plugin, named by Orca from the call (`RpcContext.plugin`); params cannot
    // name one, and the runtime method refuses any call that does not come from a plugin host.
    return handoffAnswer.parse(
      await effect(ctx, 'bots.pluginHandoff', { bot, subject: title, body })
    )
  })
} satisfies Record<string, BoundPluginHostMethod>
