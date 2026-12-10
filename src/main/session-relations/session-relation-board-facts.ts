// The Orchestration Board's extra facts per dispatch: the worker's live agent status and the bot items it works for.
// Both are read from the runtime on each board read, never stored in the relation records; a failed read leaves the
// relations as they were, so the board still shows every dispatch's state.
import type {
  SessionRelationItemRef,
  SessionRelationWorkerActivity
} from '../../shared/session-relations/session-relation-board-facts'
import type {
  SessionRelationsResult,
  SessionRelationView
} from '../../shared/session-relations/session-relation-types'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'

export type SessionRelationBoardSource = {
  /** These dispatches' workers as their execution hosts see them now. */
  readWorkers: (dispatchIds: readonly string[]) => Promise<readonly OrchestrationSessionWorker[]>
  /** The items each dispatch (or the follow-up chain it belongs to) works for, by dispatch id. */
  readItems: (
    dispatchIds: readonly string[]
  ) => Promise<ReadonlyMap<string, readonly SessionRelationItemRef[]>>
}

let boardSource: SessionRelationBoardSource | null = null

/** Lets the relation IPC reach the runtime without importing it; set once at startup. */
export function setSessionRelationBoardSource(source: SessionRelationBoardSource | null): void {
  boardSource = source
}

export function getSessionRelationBoardSource(): SessionRelationBoardSource | null {
  return boardSource
}

/** A dispatch whose worker may still be alive: open, or finished but still waiting on the user. */
export function mayHaveLiveWorker(relation: SessionRelationView): boolean {
  const live = relation.live
  if (!live || relation.manualState) {
    return false
  }
  return (
    live.status === 'pending' ||
    live.status === 'dispatched' ||
    (live.status === 'completed' && live.awaiting !== undefined)
  )
}

export function workerActivityOf(
  worker: OrchestrationSessionWorker
): SessionRelationWorkerActivity {
  return {
    activity: worker.activity ?? 'unknown',
    liveness: worker.liveness,
    lastActivityAt: worker.lastActivityAt ?? null,
    ...(worker.progressNote
      ? { progressNote: worker.progressNote, progressUpdatedAt: worker.progressUpdatedAt ?? null }
      : {})
  }
}

async function readWorkerActivity(
  source: SessionRelationBoardSource,
  relations: readonly SessionRelationView[]
): Promise<Map<string, SessionRelationWorkerActivity>> {
  const ids = relations.filter(mayHaveLiveWorker).map((relation) => relation.dispatchId)
  const byDispatch = new Map<string, SessionRelationWorkerActivity>()
  if (ids.length === 0) {
    return byDispatch
  }
  try {
    for (const worker of await source.readWorkers(ids)) {
      byDispatch.set(worker.dispatchId, workerActivityOf(worker))
    }
  } catch (error) {
    console.warn('[session-relations] could not read worker activity:', error)
  }
  return byDispatch
}

async function readItems(
  source: SessionRelationBoardSource,
  relations: readonly SessionRelationView[]
): Promise<ReadonlyMap<string, readonly SessionRelationItemRef[]>> {
  if (relations.length === 0) {
    return new Map()
  }
  try {
    return await source.readItems(relations.map((relation) => relation.dispatchId))
  } catch (error) {
    console.warn('[session-relations] could not read linked items:', error)
    return new Map()
  }
}

/** The relations with each dispatch's worker status and linked items attached, where the runtime knows them. */
export async function attachSessionRelationBoardFacts(
  result: SessionRelationsResult,
  source: SessionRelationBoardSource | null
): Promise<SessionRelationsResult> {
  if (!source || result.relations.length === 0) {
    return result
  }
  const [workers, items] = await Promise.all([
    readWorkerActivity(source, result.relations),
    readItems(source, result.relations)
  ])
  if (workers.size === 0 && items.size === 0) {
    return result
  }
  return {
    relations: result.relations.map((relation) => {
      const worker = workers.get(relation.dispatchId)
      const linked = items.get(relation.dispatchId)
      return worker || linked?.length
        ? {
            ...relation,
            ...(worker ? { worker } : {}),
            ...(linked?.length ? { items: [...linked] } : {})
          }
        : relation
    })
  }
}
