/** One agent conversation as Agent Session History names it. */
export type SessionRelationEnd = {
  agent: string
  /** The provider's own session id, the value `AiVaultSession.sessionId` shows. */
  sessionId: string
}

/** A coordinator conversation that dispatched a worker conversation; kept for good, unlike the dispatch row. */
export type SessionRelation = {
  parent: SessionRelationEnd
  child: SessionRelationEnd
  dispatchId: string
  recordedAt: number
}

export type SessionRelationsResult = { relations: SessionRelation[] }
