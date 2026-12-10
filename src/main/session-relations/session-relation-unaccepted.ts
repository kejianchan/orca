import type { SessionRelationAwaiting } from '../../shared/session-relations/session-relation-types'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { unacceptedAwaiting } from './session-relation-accept'

type DbHandle = Pick<OrchestrationDb, 'db'>

export type UnacceptedDispatch = { dispatchId: string; awaiting: SessionRelationAwaiting }

/** Follow-ups chain through `follow_up_of_dispatch_id`; a link names the first, and its follow-ups work for it too. */
function withFollowUps(db: DbHandle, dispatchIds: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const queue = [...dispatchIds]
  const followUps = db.db.prepare(
    'SELECT id FROM dispatch_contexts WHERE follow_up_of_dispatch_id = ? ORDER BY rowid ASC'
  )
  while (queue.length > 0) {
    const id = queue.shift()!
    if (seen.has(id)) {
      continue
    }
    seen.add(id)
    out.push(id)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects only id.
    for (const row of followUps.all(id) as { id: string }[]) {
      queue.push(row.id)
    }
  }
  return out
}

/**
 * The linked dispatches, and their follow-ups, that finished waiting on review or a reply and that nobody accepted
 * yet: what closing an item as done should remind its bot to accept. Never accepts anything itself.
 */
export function unacceptedLinkedDispatches(
  db: DbHandle,
  linkedDispatchIds: readonly string[]
): UnacceptedDispatch[] {
  const found: UnacceptedDispatch[] = []
  for (const dispatchId of withFollowUps(db, linkedDispatchIds)) {
    const awaiting = unacceptedAwaiting(db, dispatchId)
    if (awaiting) {
      found.push({ dispatchId, awaiting })
    }
  }
  return found
}
