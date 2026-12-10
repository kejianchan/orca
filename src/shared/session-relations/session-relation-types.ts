import type {
  SessionRelationBoardFacts,
  SessionRelationCoordinator
} from './session-relation-board-facts'

/** One agent conversation as Agent Session History names it. */
export type SessionRelationEnd = {
  agent: string
  /** The provider's own session id, the value `AiVaultSession.sessionId` shows. */
  sessionId: string
}

export type SessionRelationSettledStatus = 'completed' | 'failed' | 'circuit_broken'

/**
 * What a worker that finished its turn still waits on, as its worker_done declared with `--awaiting`:
 * `review` = the user must accept the result, `reply` = the user must answer before work goes on.
 */
export type SessionRelationAwaiting = 'review' | 'reply'

export function isSessionRelationAwaiting(value: unknown): value is SessionRelationAwaiting {
  return value === 'review' || value === 'reply'
}

/** How the dispatch ended; written once its row is about to be retired, so it outlives the row. */
export type SessionRelationFinalState = {
  status: SessionRelationSettledStatus
  failureReason?: string
  endedAt: number
  /** Only on a completed dispatch whose report declared it still waits on the user. */
  awaiting?: SessionRelationAwaiting
}

/** What the board showed for the dispatch before it was marked; `archived` = neither live nor final state was known. */
export type SessionRelationManualPrevious = {
  status: SessionRelationSettledStatus | 'archived'
  failureReason?: string
  awaiting?: SessionRelationAwaiting
}

/** A dispatch a person marked as completed on the board; the orchestration runtime is not told and keeps its own state. */
export type SessionRelationManualState = {
  status: 'completed'
  markedAt: number
  source: 'board'
  previous: SessionRelationManualPrevious
}

/**
 * One dispatch from a coordinator conversation to a worker conversation; kept for good, unlike the dispatch row.
 * The same pair has one record per dispatch, so follow-ups to the same worker are each kept.
 */
export type SessionRelation = {
  parent: SessionRelationEnd
  child: SessionRelationEnd
  dispatchId: string
  recordedAt: number
  /**
   * The Orca chat that sent the dispatch; its provider conversation (`parent`) changes on /clear while this does not.
   * Absent for a terminal coordinator, and on records written before it was kept until a backfill fills it.
   */
  parentOrcaSessionId?: string
  /** That chat's workspace when recorded, so a bot's chat keeps its bot after /clear moves the chat on. */
  parentWorkspaceId?: string
  /** Absent on records written before final states were kept, and while the dispatch is unfinished. */
  finalState?: SessionRelationFinalState
  /** A person's override from the Orchestration Board; it changes only what the board shows, never the dispatch. */
  manualState?: SessionRelationManualState
}

export type SessionRelationLiveStatus = 'pending' | 'dispatched' | SessionRelationSettledStatus

/** The dispatch row as it stands now; only present while the row has not been retired. */
export type SessionRelationLiveState = {
  status: SessionRelationLiveStatus
  failureReason?: string
  endedAt?: number
  /** Body of the oldest question the worker asked that nobody has answered yet. */
  pendingQuestion?: string
  /** That question's message id, which `orchestration reply --id` answers. */
  pendingQuestionId?: string
  /** The main session that started the dispatch; a reply from the board goes to it. */
  coordinator?: SessionRelationCoordinator
  /** Only on a completed dispatch whose report declared it still waits on the user. */
  awaiting?: SessionRelationAwaiting
}

export type SessionRelationView = SessionRelation & {
  live?: SessionRelationLiveState
} & SessionRelationBoardFacts

export type SessionRelationsResult = { relations: SessionRelationView[] }

export type SessionRelationManualStateArgs = { dispatchId: string; completed: boolean }

/** Why a dispatch cannot be marked completed: it can still change, or it is completed already. */
export type SessionRelationManualBlock =
  | 'pending'
  | 'running'
  | 'question'
  | 'completed'
  | 'unknown'

export type SessionRelationManualStateResult =
  | { ok: true }
  | { ok: false; reason: SessionRelationManualBlock }
