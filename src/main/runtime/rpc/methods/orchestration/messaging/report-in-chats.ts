import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'

/** A report proves its follow-up started; the delivery may start waiting on the owner, and its helpers' open
 *  decisions join its main chat. Loaded on call to keep the chat host out of the report path. */
export function showReportInChats(db: OrchestrationDb, dispatchId: string): void {
  void Promise.all([
    import('../../../../../session-relations/chat-reviews'),
    import('../../../../../session-relations/review-chat-lines'),
    import('../../../../../session-relations/record-confirmed-follow-up')
  ])
    .then(async ([{ notifyChatReviewsChanged }, { noteHelperDecisions }, confirmed]) => {
      await confirmed.recordConfirmedFollowUp(db, dispatchId)
      notifyChatReviewsChanged()
      await noteHelperDecisions(db, dispatchId)
    })
    .catch((error: unknown) => {
      console.warn('[orchestration] a report was not shown in its chat', dispatchId, error)
    })
}
