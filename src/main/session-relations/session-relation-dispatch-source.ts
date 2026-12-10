import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'

let getDispatchDb: () => Pick<OrchestrationDb, 'db'> | null = () => null

/** Lets the relation IPC read dispatch state without importing the runtime; set once at startup. */
export function setSessionRelationDispatchSource(
  source: () => Pick<OrchestrationDb, 'db'> | null
): void {
  getDispatchDb = source
}

export function getSessionRelationDispatchDb(): Pick<OrchestrationDb, 'db'> | null {
  return getDispatchDb()
}
