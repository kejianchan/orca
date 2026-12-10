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

/**
 * One dispatch from a coordinator conversation to a worker conversation; kept for good, unlike the dispatch row.
 * The same pair has one record per dispatch, so follow-ups to the same worker are each kept.
 */
export type SessionRelation = {
  parent: SessionRelationEnd
  child: SessionRelationEnd
  dispatchId: string
  recordedAt: number
  /** Absent on records written before final states were kept, and while the dispatch is unfinished. */
  finalState?: SessionRelationFinalState
}

export type SessionRelationLiveStatus = 'pending' | 'dispatched' | SessionRelationSettledStatus

/** The dispatch row as it stands now; only present while the row has not been retired. */
export type SessionRelationLiveState = {
  status: SessionRelationLiveStatus
  failureReason?: string
  endedAt?: number
  /** Body of the oldest question the worker asked that nobody has answered yet. */
  pendingQuestion?: string
  /** Only on a completed dispatch whose report declared it still waits on the user. */
  awaiting?: SessionRelationAwaiting
}

export type SessionRelationView = SessionRelation & { live?: SessionRelationLiveState }

export type SessionRelationsResult = { relations: SessionRelationView[] }
