import { useState } from 'react'
import { translate } from '@/i18n/i18n'
import { acceptFailureMessage } from '@/components/orchestration-board/orchestration-board-accept-failure'
import type { SessionRelationAcceptArgs } from '../../../../../shared/session-relations/session-relation-types'
import { refreshChatReviews } from './chat-reviews-store'

/** Why the change did not save; null when it did. */
async function saveAcceptance(args: SessionRelationAcceptArgs): Promise<string | null> {
  try {
    const result = await window.api.aiVault.acceptSessionRelationDispatch(args)
    return result.ok ? null : acceptFailureMessage(result.reason)
  } catch (error) {
    console.warn('[chat-reviews] could not save:', error)
    return translate('orchestrationBoard.manual.toast.failed', 'Could not save the change.')
  }
}

/** Records or removes an acceptance from a chat button; one click at a time, with why it failed. */
export function useDispatchReviewAction(chatSessionId: string, dispatchId: string) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const run = async (accepted: boolean): Promise<void> => {
    setBusy(true)
    setFailure(null)
    setFailure(await saveAcceptance({ dispatchId, accepted, chatSessionId }))
    setBusy(false)
    refreshChatReviews(chatSessionId)
  }

  return { busy, failure, run }
}
