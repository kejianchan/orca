import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isPluginPlainLine } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Host API 1.13: showing the session of an orchestration dispatch, as the board does. */

export const PLUGIN_DISPATCH_ID_MAX = 128
export const PLUGIN_DISPATCH_TITLE_MAX = 512

const openWorkerParams = lazyZodSchema(() =>
  z.strictObject({
    /** A dispatch of this computer's orchestration, `ctx_…`. */
    dispatchId: z
      .string()
      .min(1)
      .max(PLUGIN_DISPATCH_ID_MAX)
      .refine(isPluginPlainLine, 'dispatchId must be plain text'),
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

export const PLUGIN_ORCHESTRATION_API = {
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
