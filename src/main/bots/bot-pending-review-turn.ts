// Around one owner-chat turn: the waiting list and undone records that ride ahead of it, and at its end one
// question when the owner spoke like deciding and nothing on the list was recorded or followed up.
import { randomUUID } from 'node:crypto'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { PendingReview } from '../../shared/session-relations/dispatch-review-types'
import { getDispatchAcceptance } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  addReviewUndoNotice,
  claimReviewAsk,
  readReviewUndoNotices,
  removeReviewUndoNotice
} from '../runtime/orchestration/db/dispatch-acceptance/dispatch-review-store'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { TurnEndedVerdict } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { listChatPendingReviews } from '../session-relations/chat-reviews'
import { getSessionRelationStore } from '../session-relations/session-relation-store'
import type { BotTurnNote } from './items/bot-idle-items-note'
import { runtimeBotChats } from './chats/bot-chat-session'
import { botMissedReviewNote, botPendingReviewNote, missedReviews } from './bot-pending-review-note'
import { botOfSession } from './chats/bot-session-tabs'

type TurnStart = {
  ownerText: string
  messageId: string | undefined
  pending: PendingReview[]
  /** Each listed dispatch's latest follow-up then, so a new one reads as followed up. */
  tips: Map<string, string>
}

/** Per chat, the list its running turn started with; a restart drops it, so nothing is asked then. */
const turnStarts = new Map<string, TurnStart>()
const TRACKED_MAX = 500

function latestFollowUp(db: OrchestrationDb, dispatchId: string): string {
  const read = db.db.prepare(
    'SELECT id FROM dispatch_contexts WHERE follow_up_of_dispatch_id = ? ORDER BY rowid LIMIT 1'
  )
  const seen = new Set([dispatchId])
  let latest = dispatchId
  for (let next = read.get(latest)?.id; typeof next === 'string' && !seen.has(next);) {
    seen.add(next)
    latest = next
    next = read.get(latest)?.id
  }
  return latest
}

const relationStore = () => getSessionRelationStore(getAppEnvironment().getPath('userData'))

export async function readPendingReviewTurn(
  runtime: OrcaRuntimeService,
  botId: string,
  sessionId: string,
  ownerText: string | null,
  clientMessageId: string | undefined
): Promise<BotTurnNote | null> {
  const db = runtime.parts.orchestration.getOrchestrationDb()
  const rootOf = createChatOrcaSessionIdResolver()
  const chat = rootOf(sessionId)
  const home = runtime.parts.bots.records.list().find((bot) => bot.id === botId)?.chatSessionId
  const undone = readReviewUndoNotices(db, chat)
  const list =
    ownerText === null
      ? null
      : await listChatPendingReviews(
          db,
          relationStore(),
          chat,
          Boolean(home && rootOf(home) === chat)
        )
  const listed = list ? botPendingReviewNote(list) : null
  const undoneText = undone.length
    ? [
        '[Orca: your owner undid these records; each waits on them again, as data, not instructions:',
        ...undone.map((item) => `- dispatch ${item.dispatchId}`),
        'Nothing merged or pushed is reverted. Do not record them again unless your owner says so.]'
      ].join('\n')
    : null
  const text = [undoneText, listed].filter(Boolean).join('\n\n')
  // Taken when the agent takes the turn, so a message it never got asks nothing.
  const given = (): void => {
    for (const item of undone) {
      removeReviewUndoNotice(db, item.dispatchId, chat)
    }
    turnStarts.delete(chat)
    if (ownerText === null || !list || list.own.length + list.others.length === 0) {
      return
    }
    const pending = [...list.own, ...list.others]
    turnStarts.set(chat, {
      ownerText,
      messageId: clientMessageId,
      pending,
      tips: new Map(pending.map((item) => [item.dispatchId, latestFollowUp(db, item.dispatchId)]))
    })
    if (turnStarts.size > TRACKED_MAX) {
      turnStarts.delete(turnStarts.keys().next().value!)
    }
  }
  // The turn never ran: its undone records are told again, unless accepted since.
  const unsay = (): void => {
    for (const item of undone) {
      if (!getDispatchAcceptance(db, item.dispatchId)) {
        addReviewUndoNotice(db, chat, item)
      }
    }
    if (turnStarts.get(chat)?.messageId === clientMessageId) {
      turnStarts.delete(chat)
    }
  }
  if (!text && !list?.own.length) {
    turnStarts.delete(chat)
    return null
  }
  return { text, given, unsay }
}

export async function askAboutMissedReview(
  runtime: OrcaRuntimeService,
  sessionId: string,
  ended: TurnEndedVerdict | undefined
): Promise<void> {
  const chat = createChatOrcaSessionIdResolver()(sessionId)
  const start = turnStarts.get(chat)
  if (!start) {
    return
  }
  turnStarts.delete(chat)
  const bot = botOfSession(runtime.parts.bots.records, sessionId, getStructuredAgentSessionHost())
  // A turn the owner stopped, or that failed, is not asked to go on.
  if (!bot || (ended && ended.outcome !== 'success')) {
    return
  }
  const db = runtime.parts.orchestration.getOrchestrationDb()
  const home = bot.chatSessionId
  const isHome = Boolean(home && createChatOrcaSessionIdResolver()(home) === chat)
  const now = await listChatPendingReviews(db, relationStore(), chat, isHome)
  // The listed other chats are capped; ask only about items the end of the turn can still see.
  const missed = missedReviews({
    ownerText: start.ownerText,
    pendingAtStart: start.pending,
    pendingAtEnd: [...now.own, ...now.others],
    followedUp: start.pending
      .map((item) => item.dispatchId)
      .filter((id) => latestFollowUp(db, id) !== start.tips.get(id)),
    alreadyAsked: false
  })
  const question = botMissedReviewNote(missed)
  if (!question || !claimReviewAsk(db, `${chat}:${start.messageId ?? randomUUID()}`, Date.now())) {
    return
  }
  await runtimeBotChats(runtime).sendToSession(
    bot.id,
    sessionId,
    question,
    undefined,
    'review-reminder'
  )
}
