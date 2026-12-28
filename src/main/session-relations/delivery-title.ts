// The one title a delivery goes by, shared by the waiting card and the rows and notes about it in chats.
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { chainBackFrom } from './delivery-chain'
import {
  readDispatchOriginRows,
  reportOf,
  type DbHandle,
  type DispatchOriginRow
} from './session-relation-dispatch-rows'

// The Task title upstream writes on every automatic follow-up.
const AUTO_FOLLOW_UP_TITLE = 'New messages'

/** The report's subject, else the round's Task title, looking further back past automatic follow-ups. */
export function deliveryTitleOf(
  db: DbHandle,
  relations: readonly SessionRelation[],
  dispatchId: string,
  row: DispatchOriginRow | undefined
): string {
  const recordedTitle = (id: string): string | undefined =>
    relations.find((other) => other.dispatchId === id)?.finalState?.title
  const subject = row ? reportOf(row).subject?.trim() : undefined
  if (subject) {
    return subject
  }
  const own = (row ? row.task_title : recordedTitle(dispatchId)) || dispatchId
  if (own !== AUTO_FOLLOW_UP_TITLE) {
    return own
  }
  const seen = new Set<string>()
  for (let id: string | undefined = dispatchId; id && !seen.has(id);) {
    seen.add(id)
    // Cleaned rows leave only the records, where the earlier round names this one as its follow-up.
    id =
      chainBackFrom(db, id)[1] ??
      relations.find((other) => other.followUpDispatchId === id)?.dispatchId
    if (!id) {
      break
    }
    const earlier = readDispatchOriginRows(db, [id]).get(id)
    const title = earlier ? earlier.task_title : recordedTitle(id)
    if (title && title !== AUTO_FOLLOW_UP_TITLE) {
      return title
    }
  }
  return own
}
