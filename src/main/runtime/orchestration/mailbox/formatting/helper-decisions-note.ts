import {
  formatHelperDecisions,
  listUnsettledHelperDecisions
} from '../../../../session-relations/helper-decisions'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { MessageRow } from '../../db/orchestration-records'

/**
 * What Orca adds after a worker's report: its helpers' decisions nobody answered yet. Read when the report is
 * shown; the report and the stored result stay as written. A failed read adds nothing.
 */
export function helperDecisionsNote(
  message: Pick<MessageRow, 'type' | 'payload'>,
  source: { db?: OrchestrationDb['db'] } | undefined
): string | null {
  const db = source?.db
  if (message.type !== 'worker_done' || !db || !message.payload) {
    return null
  }
  try {
    const payload: unknown = JSON.parse(message.payload)
    const dispatchId =
      typeof payload === 'object' && payload !== null && 'dispatchId' in payload
        ? payload.dispatchId
        : undefined
    return typeof dispatchId === 'string'
      ? formatHelperDecisions(listUnsettledHelperDecisions({ db }, dispatchId))
      : null
  } catch (error) {
    console.warn('[orchestration] helper decisions were not added to a report', error)
    return null
  }
}
