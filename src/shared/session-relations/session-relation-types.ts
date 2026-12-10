/** One agent conversation as Agent Session History names it. */
export type SessionRelationEnd = {
  agent: string
  /** The provider's own session id, the value `AiVaultSession.sessionId` shows. */
  sessionId: string
}

export type SessionRelationSettledStatus = 'completed' | 'failed' | 'circuit_broken'

/** How the dispatch ended; written once its row is about to be retired, so it outlives the row. */
export type SessionRelationFinalState = {
  status: SessionRelationSettledStatus
  failureReason?: string
  endedAt: number
}

/** A coordinator conversation that dispatched a worker conversation; kept for good, unlike the dispatch row. */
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
}

export type SessionRelationView = SessionRelation & { live?: SessionRelationLiveState }

export type SessionRelationsResult = { relations: SessionRelationView[] }
