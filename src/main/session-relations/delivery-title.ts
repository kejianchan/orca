// The one title a delivery goes by, shared by the waiting card and the rows and notes about it in chats.
import { AUTO_FOLLOW_UP_TITLE } from '../../shared/session-relations/auto-follow-up-title'
import type {
  SessionRelation,
  SessionRelationView
} from '../../shared/session-relations/session-relation-types'
import { chainBackFrom } from './delivery-chain'
import {
  readDispatchRows,
  reportOf,
  type DbHandle,
  type DispatchStateRow
} from './session-relation-dispatch-rows'

/** The report's subject, else the round's Task title, looking further back past automatic follow-ups. */
export function deliveryTitleOf(
  db: DbHandle | null,
  relations: readonly SessionRelation[],
  dispatchId: string,
  row: DispatchStateRow | undefined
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
      (db ? chainBackFrom(db, id)[1] : undefined) ??
      relations.find((other) => other.followUpDispatchId === id)?.dispatchId
    if (!id) {
      break
    }
    const earlier = db ? readDispatchRows(db, [id]).get(id) : undefined
    const title = earlier ? earlier.task_title : recordedTitle(id)
    if (title && title !== AUTO_FOLLOW_UP_TITLE) {
      return title
    }
  }
  return own
}

/** A stand-in name for a worker chat the board would otherwise call by the automatic follow-up title. */
export function withAutoFollowUpTitle(
  db: DbHandle | null,
  relations: readonly SessionRelation[],
  view: SessionRelationView,
  row?: DispatchStateRow
): SessionRelationView {
  if ((row ? row.task_title : view.finalState?.title) !== AUTO_FOLLOW_UP_TITLE) {
    return view
  }
  const title = deliveryTitleOf(db, relations, view.dispatchId, row)
  return title === AUTO_FOLLOW_UP_TITLE ? view : { ...view, autoFollowUpTitle: title }
}
