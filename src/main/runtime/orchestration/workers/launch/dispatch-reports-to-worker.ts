import { isMainSessionDispatch } from '../../../../session-relations/dispatch-review-facts'
import type { OrchestrationDb } from '../../db/orchestration-db'

/** Whether the session that dispatched this worker is itself a dispatched worker, so its report goes there. */
export function dispatchReportsToWorker(db: OrchestrationDb, dispatchId: string): boolean {
  const dispatch = db.dispatches.getDispatchContextById(dispatchId)
  return dispatch ? !isMainSessionDispatch(db, dispatch) : false
}
