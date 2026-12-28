// The rows Orca writes into main chats from its own records: an acceptance recorded, and a helper's open decision.
// An undo writes no row (the row reads its state), but the chats that showed it tell their bot on its next turn.
import type { DispatchReviewNote } from '../../shared/session-relations/dispatch-review-types'
import type {
  SessionRelation,
  SessionRelationAcceptance
} from '../../shared/session-relations/session-relation-types'
import {
  addReviewUndoNotice,
  readReviewChats,
  recordReviewChat,
  removeReviewUndoNotice
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { dispatchReviewNoteBody } from '../../shared/session-relations/dispatch-review-note'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { appendOrcaChatCard } from '../runtime/orca-chat-card'
import { chatReviewSource } from './chat-reviews'
import { isMainSessionDispatch, workerSessionsOf } from './dispatch-review-facts'
import { deliveryTitleOf } from './delivery-title'
import { listUnsettledHelperDecisions, oneLine } from './helper-decisions'
import { readDispatchOriginRows, type DbHandle } from './session-relation-dispatch-rows'
import type { SessionRelationStore } from './session-relation-store'

const DETAIL_CHARS = 200

type DispatchFacts = {
  /** The main chat at the top of the dispatch's chain of creators. */
  mainChat: string | null
  /** Whether that chat sent this dispatch itself (not one of its workers). */
  direct: boolean
  title: string
  runId: string | null
}

function factsOf(
  db: DbHandle,
  relations: readonly SessionRelation[],
  dispatchId: string
): DispatchFacts {
  const relation = relations.find((entry) => entry.dispatchId === dispatchId)
  let row = readDispatchOriginRows(db, [dispatchId]).get(dispatchId)
  const title = deliveryTitleOf(db, relations, dispatchId, row)
  const runId = row?.run_id ?? null
  const seen = new Set([dispatchId])
  if (row) {
    const direct = isMainSessionDispatch(db, row)
    while (row?.creator_dispatch_id && !seen.has(row.creator_dispatch_id)) {
      seen.add(row.creator_dispatch_id)
      row =
        readDispatchOriginRows(db, [row.creator_dispatch_id]).get(row.creator_dispatch_id) ?? row
    }
    return { mainChat: row.creator_orca_session_id, direct, title, runId }
  }
  const workers = workerSessionsOf(relations)
  const direct = relation !== undefined && !workers.has(relation.parent.sessionId)
  let top = relation
  while (top && workers.has(top.parent.sessionId)) {
    const parent = top.parent.sessionId
    top = relations.find((entry) => entry.child.sessionId === parent && !seen.has(entry.dispatchId))
    if (top) {
      seen.add(top.dispatchId)
    }
  }
  return { mainChat: top?.parentOrcaSessionId ?? null, direct, title, runId }
}

async function writeLine(
  db: DbHandle,
  chat: string,
  runId: string | null,
  note: DispatchReviewNote
): Promise<void> {
  recordReviewChat(db, note.dispatchId, chat, runId)
  await appendOrcaChatCard(
    chat,
    {
      // Named by the record it shows, so writing it again changes nothing.
      // A follow-up's "changes" has no record of its own: one row per dispatch.
      messageId: `dispatch-review:${note.kind}:${note.dispatchId}${note.kind === 'changes' ? '' : `:${note.at}`}`,
      body: dispatchReviewNoteBody(note)
    },
    'showing a delivery record in its chat'
  )
}

export async function noteReviewChange(
  db: DbHandle,
  store: SessionRelationStore,
  change: {
    dispatchId: string
    /** Null: the record was removed. */
    acceptance: SessionRelationAcceptance | null
    /** The chat it was recorded or removed in, and whether that chat's agent did it itself. */
    chat?: { sessionId: string; agent: boolean }
  }
): Promise<void> {
  if (!getStructuredAgentSessionHost()) {
    return
  }
  const { dispatchId, acceptance } = change
  const rootOf = createChatOrcaSessionIdResolver()
  const facts = factsOf(db, await store.list(), dispatchId)
  const main = facts.mainChat ? rootOf(facts.mainChat) : null
  const from = change.chat ? rootOf(change.chat.sessionId) : null

  if (!acceptance) {
    const chats = new Set([...readReviewChats(db, dispatchId), ...(main ? [main] : [])])
    if (change.chat?.agent && from) {
      chats.delete(from)
    }
    for (const chat of chats) {
      addReviewUndoNotice(db, chat, { dispatchId, title: facts.title })
    }
    return
  }
  removeReviewUndoNotice(db, dispatchId)
  // A worker's chat shows no rows: only main chats do.
  const source =
    from &&
    from !== main &&
    !db.db
      .prepare('SELECT 1 FROM dispatch_contexts WHERE assignee_orca_session_id = ? LIMIT 1')
      .get(from)
      ? from
      : null
  const note: DispatchReviewNote = {
    dispatchId,
    kind: acceptance.kind,
    title: facts.title,
    at: acceptance.at
  }
  // A helper's decision already has its row in the main chat, which now reads as answered.
  if (main && facts.direct) {
    const home = source !== null && chatReviewSource()?.isHomeChat(source) === true
    await writeLine(db, main, facts.runId, {
      ...note,
      ...(source
        ? { sourceChat: { chatId: source, ...(home ? { home: true as const } : {}) } }
        : {})
    })
  }
  if (source) {
    await writeLine(db, source, facts.runId, note)
  }
}

/** After a main chat's worker delivered: one "needs you" row for each open decision of its helpers. */
export async function noteHelperDecisions(db: DbHandle, dispatchId: string): Promise<void> {
  if (!getStructuredAgentSessionHost()) {
    return
  }
  const row = readDispatchOriginRows(db, [dispatchId]).get(dispatchId)
  if (
    row?.status !== 'completed' ||
    !row.creator_orca_session_id ||
    !isMainSessionDispatch(db, row)
  ) {
    return
  }
  const main = createChatOrcaSessionIdResolver()(row.creator_orca_session_id)
  for (const decision of listUnsettledHelperDecisions(db, dispatchId)) {
    await writeLine(db, main, row.run_id, {
      dispatchId: decision.dispatchId,
      kind: 'needs_you',
      title: decision.title,
      at: decision.endedAt,
      ...(decision.body ? { detail: oneLine(decision.body, DETAIL_CHARS) } : {})
    })
  }
}

/** A follow-up carried the owner's wish for changes: one row in the main chat that sent the delivery. */
export async function noteChangesRequested(
  db: DbHandle,
  store: SessionRelationStore,
  dispatchId: string,
  at: number
): Promise<void> {
  if (!getStructuredAgentSessionHost()) {
    return
  }
  const row = readDispatchOriginRows(db, [dispatchId]).get(dispatchId)
  if (!row?.creator_orca_session_id) {
    return
  }
  const main = createChatOrcaSessionIdResolver()(row.creator_orca_session_id)
  await writeLine(db, main, row.run_id, {
    dispatchId,
    kind: 'changes',
    title: deliveryTitleOf(db, await store.list(), dispatchId, row),
    at
  })
}
