// What the Orchestration Board shows beside a dispatch's state, read fresh on each board read and never stored in the
// relation records: the worker's live agent status and the bot items the dispatch works for.
import type { BotItemStatus } from '../bots/items/bot-items'
import type { OrchestrationSessionWorkerActivity } from '../orchestration-session-workers'

/** A dispatch's worker as its execution host sees it now; only for dispatches that may still have a live worker. */
export type SessionRelationWorkerActivity = {
  /** The agent's own reported state; `unknown` without a fresh report. */
  activity: OrchestrationSessionWorkerActivity
  /** The host's verdict on the worker's process; contact loss is never read as an exit. */
  liveness: 'live' | 'unverifiable' | 'exited'
  /** When the agent last reported any status; null when it never did. */
  lastActivityAt: number | null
  /** The worker's last `task-update --note`, and when it wrote it. */
  progressNote?: string
  progressUpdatedAt?: number | null
}

/** A bot item the dispatch was started for or linked to. */
export type SessionRelationItemRef = {
  uid: string
  number: number
  title: string
  status: BotItemStatus
  /** The bot whose Items list holds it. */
  ownerBotId: string
}

/** The main session that started the dispatch, as the dispatch row names it: its Orca session or its pane. */
export type SessionRelationCoordinator = {
  orcaSessionId: string | null
  paneKey: string | null
}

export type SessionRelationBoardFacts = {
  worker?: SessionRelationWorkerActivity
  /** Empty or absent when no item links the dispatch or its follow-up chain. */
  items?: SessionRelationItemRef[]
}
