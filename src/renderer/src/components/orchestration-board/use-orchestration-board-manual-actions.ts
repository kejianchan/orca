import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { SessionRelationManualBlock } from '../../../../shared/session-relations/session-relation-types'

export type OrchestrationBoardManualActions = {
  /** Marks a dispatch completed on the board, or removes the mark; the orchestration runtime is not touched. */
  setCompleted: (dispatchId: string, completed: boolean) => void
  /** Dispatches whose change is still being saved; their controls stay disabled meanwhile. */
  busy: ReadonlySet<string>
}

function failureMessage(reason: SessionRelationManualBlock): string {
  switch (reason) {
    case 'pending':
    case 'running':
    case 'question':
      return translate(
        'orchestrationBoard.manual.toast.notSettled',
        'This dispatch is still open, so it cannot be marked as completed.'
      )
    case 'completed':
      return translate(
        'orchestrationBoard.manual.toast.alreadyCompleted',
        'This dispatch has already completed.'
      )
    case 'unknown':
      return translate(
        'orchestrationBoard.manual.toast.unknown',
        'This dispatch record could not be found.'
      )
  }
}

/** Board-only override actions; refreshes the board after each change so the new state shows at once. */
export function useOrchestrationBoardManualActions(
  refresh: () => void
): OrchestrationBoardManualActions {
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())

  const setCompleted = useCallback(
    (dispatchId: string, completed: boolean): void => {
      setBusy((current) => new Set(current).add(dispatchId))
      void window.api.aiVault
        .setSessionRelationManualState({ dispatchId, completed })
        .then((result) => {
          if (!result.ok) {
            toast.error(failureMessage(result.reason))
            return
          }
          toast.success(
            completed
              ? translate('orchestrationBoard.manual.toast.marked', 'Marked as completed')
              : translate('orchestrationBoard.manual.toast.unmarked', 'Manual mark removed')
          )
        })
        .catch((error: unknown) => {
          console.warn('[orchestration-board] could not save the manual mark:', error)
          toast.error(
            translate('orchestrationBoard.manual.toast.failed', 'Could not save the change.')
          )
        })
        .finally(() => {
          setBusy((current) => {
            const next = new Set(current)
            next.delete(dispatchId)
            return next
          })
          refresh()
        })
    },
    [refresh]
  )

  return { setCompleted, busy }
}
