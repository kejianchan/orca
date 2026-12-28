import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { recordDeferredFollowUpReview } from './deferred-follow-up-review'
import type { DbHandle } from './session-relation-dispatch-rows'
import { getSessionRelationStore } from './session-relation-store'

/** A dispatch was seen to have started; records the choice kept for it, if it is such a follow-up. */
export function recordConfirmedFollowUp(db: DbHandle, dispatchId: string): Promise<void> {
  return recordDeferredFollowUpReview(
    db,
    getSessionRelationStore(getAppEnvironment().getPath('userData')),
    dispatchId
  )
}
