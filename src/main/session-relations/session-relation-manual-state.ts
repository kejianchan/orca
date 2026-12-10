import type { SessionRelationManualStateResult } from '../../shared/session-relations/session-relation-types'
import { sessionRelationManualEligibility } from '../../shared/session-relations/session-relation-manual-state'
import { listSessionRelationsWithLiveState } from './session-relation-dispatch-state'
import type { SessionRelationStore } from './session-relation-store'

type DbHandle = Parameters<typeof listSessionRelationsWithLiveState>[0]

const MAX_DISPATCH_ID_LENGTH = 256

/** The IPC payload, checked: the renderer is not trusted to send a well-formed one. */
export function parseManualStateArgs(
  args: unknown
): { dispatchId: string; completed: boolean } | null {
  if (typeof args !== 'object' || args === null) {
    return null
  }
  const dispatchId = 'dispatchId' in args ? args.dispatchId : undefined
  const completed = 'completed' in args ? args.completed : undefined
  if (
    typeof dispatchId !== 'string' ||
    dispatchId.length === 0 ||
    dispatchId.length > MAX_DISPATCH_ID_LENGTH ||
    typeof completed !== 'boolean'
  ) {
    return null
  }
  return { dispatchId, completed }
}

/**
 * Marks a recorded dispatch completed on the Orchestration Board, or removes that mark. Only the permanent relation
 * record changes; the dispatch, its Task and the coordinator are left alone. The dispatch's real state is re-read here
 * so a renderer cannot mark one that is still open.
 */
export async function setSessionRelationManualCompleted(
  db: DbHandle,
  store: SessionRelationStore,
  args: unknown,
  now: number = Date.now()
): Promise<SessionRelationManualStateResult> {
  const parsed = parseManualStateArgs(args)
  if (!parsed) {
    return { ok: false, reason: 'unknown' }
  }
  if (!parsed.completed) {
    return (await store.setManualState(parsed.dispatchId, null))
      ? { ok: true }
      : { ok: false, reason: 'unknown' }
  }
  const { relations } = await listSessionRelationsWithLiveState(db, store)
  const relation = relations.find((entry) => entry.dispatchId === parsed.dispatchId)
  if (!relation) {
    return { ok: false, reason: 'unknown' }
  }
  if (relation.manualState) {
    // Marked already; keep the first mark's time and the state it replaced.
    return { ok: true }
  }
  const eligibility = sessionRelationManualEligibility(relation)
  if (!eligibility.ok) {
    return eligibility
  }
  const saved = await store.setManualState(parsed.dispatchId, {
    status: 'completed',
    markedAt: now,
    source: 'board',
    previous: eligibility.previous
  })
  return saved ? { ok: true } : { ok: false, reason: 'unknown' }
}
