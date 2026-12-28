import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { acceptFailureMessage } from '@/components/orchestration-board/orchestration-board-accept-failure'
import { refreshChatReviews } from './chat-reviews-store'

/** Records or removes an acceptance from a chat button; one click at a time, with why it failed. */
export function useDispatchReviewAction(chatSessionId: string, dispatchId: string) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const run = async (accepted: boolean): Promise<void> => {
    setBusy(true)
    setFailure(null)
    try {
      const result = await window.api.aiVault.acceptSessionRelationDispatch({
        dispatchId,
        accepted,
        chatSessionId
      })
      if (!result.ok) {
        setFailure(acceptFailureMessage(result.reason))
      }
    } catch (error) {
      console.warn('[chat-reviews] could not save:', error)
      setFailure(t('orchestrationBoard.manual.toast.failed', 'Could not save the change.'))
    } finally {
      setBusy(false)
      refreshChatReviews(chatSessionId)
    }
  }

  return { busy, failure, run }
}
