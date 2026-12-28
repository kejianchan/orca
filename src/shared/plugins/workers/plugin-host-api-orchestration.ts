import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isPluginPlainLine } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Host API 1.13: showing the session of an orchestration dispatch, as the board does.
 *  Host API 1.14: recording the person's acceptance of a dispatch.
 *  Host API 1.15: stopping a dispatch's session. */

export const PLUGIN_DISPATCH_ID_MAX = 128
export const PLUGIN_DISPATCH_TITLE_MAX = 512
export const PLUGIN_ACCEPT_NOTE_MAX = 500

const dispatchIdSchema = lazyZodSchema(() =>
  z
    .string()
    .min(1)
    .max(PLUGIN_DISPATCH_ID_MAX)
    .refine(isPluginPlainLine, 'dispatchId must be plain text')
)

const openWorkerParams = lazyZodSchema(() =>
  z.strictObject({
    /** A dispatch of this computer's orchestration, `ctx_…`. */
    dispatchId: dispatchIdSchema,
    /** What Orca's notices call the session; the dispatch id without it. */
    title: z
      .string()
      .min(1)
      .max(PLUGIN_DISPATCH_TITLE_MAX)
      .refine(isPluginPlainLine, 'title must be one line of plain text')
      .optional()
  })
)
const openWorkerResult = lazyZodSchema(() =>
  z.object({
    /** False when nothing was shown. */
    opened: z.boolean(),
    /** With `opened: false`: the person picked another session or view while it was opening.
     *  Without it, Orca found no session or conversation log to show. */
    superseded: z.literal(true).optional()
  })
)

const acceptParams = lazyZodSchema(() =>
  z.strictObject({
    /** A dispatch of this computer's orchestration, `ctx_…`. */
    dispatchId: dispatchIdSchema,
    /** True records the acceptance; false removes the one this plugin recorded. */
    accepted: z.boolean(),
    /** Kept with the acceptance. */
    note: z
      .string()
      .max(PLUGIN_ACCEPT_NOTE_MAX)
      .refine(isPluginPlainLine, 'note must be one line of plain text')
      .optional()
  })
)
const acceptResult = lazyZodSchema(() =>
  z.union([
    z.object({
      ok: z.literal(true),
      /** Whether this call changed the record. */
      changed: z.boolean(),
      /** Whether the record there is now, or the one just removed, is this plugin's. */
      own: z.boolean()
    }),
    z.object({
      ok: z.literal(false),
      reason: z.enum([
        'pending',
        'running',
        'not_awaiting',
        'failed',
        'remote',
        'unknown',
        'awaits_reply',
        'not_own'
      ])
    })
  ])
)

const stopWorkerParams = lazyZodSchema(() =>
  z.strictObject({
    /** A dispatch of this computer's orchestration, `ctx_…`. */
    dispatchId: dispatchIdSchema
  })
)
const stopWorkerResult = lazyZodSchema(() =>
  z.union([
    z.object({
      ok: z.literal(true),
      /** It had ended before this call. */
      alreadyFinished: z.boolean(),
      /** Helper sessions under it that this call stopped. */
      helpersStopped: z.number().int().nonnegative(),
      /** Helpers set to stay open, which were left running; absent when there are none. */
      helpersKeptOpen: z.number().int().positive().optional()
    }),
    z.object({
      ok: z.literal(false),
      reason: z.enum(['kept_open', 'remote', 'unknown', 'unconfirmed'])
    })
  ])
)

export const PLUGIN_ORCHESTRATION_API = {
  'orchestration.stopWorker': spec({
    summary:
      'Stops the session of a running dispatch and every helper under it, as `orca orchestration worker-stop` does. Call it only when the person asks for that session to stop. A session set to stay open is refused (`kept_open`); `unconfirmed` means Orca could not prove it stopped. Only dispatches of this computer.',
    since: 15,
    scope: 'any-workspace',
    capability: 'orchestration:stop',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: stopWorkerParams,
    result: stopWorkerResult
  }),
  'orchestration.accept': spec({
    summary:
      'Records (`accepted: true`) or removes (`accepted: false`) the acceptance of a finished dispatch that waits on review, on behalf of the person. Orca records it as `plugin:<plugin key>`, never as a param says. A dispatch waiting on a reply is refused (`awaits_reply`); an acceptance someone else recorded is kept, and removing it is refused (`not_own`). Only dispatches of this computer.',
    since: 14,
    scope: 'any-workspace',
    capability: 'orchestration:accept',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: acceptParams,
    result: acceptResult
  }),
  'orchestration.openWorker': spec({
    summary:
      "Shows the session of an orchestration dispatch in Orca's window, as clicking it on the orchestration board does: its chat tab, else its terminal, reopened if Orca closed it, else its read-only conversation log. `superseded` means a newer pick replaced the open, which is no error; a host Orca cannot reach rejects. Only dispatches of this computer; desktop app only. Reopening a closed session can take longer than other host calls.",
    since: 13,
    scope: 'desktop',
    capability: 'workspace:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: openWorkerParams,
    result: openWorkerResult
  })
}
