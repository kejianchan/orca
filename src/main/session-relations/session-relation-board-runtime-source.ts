// The runtime reads behind the Orchestration Board's extra facts: worker status as worker-show reads it, and the bot
// items a dispatch works for. Nothing is read while the runtime has no orchestration database yet.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { dispatchItemUid, lineageAncestors } from '../bots/items/bot-item-dispatch-facts'
import type { SessionRelationBoardSource } from './session-relation-board-facts'
import { readSessionRelationItems } from './session-relation-board-items'

export function runtimeSessionRelationBoardSource(
  runtime: OrcaRuntimeService
): SessionRelationBoardSource {
  return {
    readWorkers: async (dispatchIds) => {
      if (!runtime.parts.orchestration.getExistingOrchestrationDb()) {
        return []
      }
      // Loaded on first read, as Bot Activity loads it, so the relation IPC stays light at startup.
      const { readDispatchWorkers } =
        await import('../runtime/rpc/methods/orchestration/worker/session-workers-method')
      return readDispatchWorkers(runtime, dispatchIds, { lostTerminalsEnded: true })
    },
    readItems: async (dispatchIds) => {
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      if (!db) {
        return new Map()
      }
      return readSessionRelationItems(
        {
          store: await runtime.parts.bots.botItems.existingStore(false),
          lineage: (dispatchId) => lineageAncestors(db, dispatchId),
          startedFor: (dispatchId) => dispatchItemUid(db, dispatchId)
        },
        dispatchIds
      )
    }
  }
}
