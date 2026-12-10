import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type {
  SessionRelationAcceptBlock,
  SessionRelationManualBlock
} from '../../../../shared/session-relations/session-relation-types'
import type { BoardManualOffer } from './orchestration-board-manual'

export type OrchestrationBoardManualActions = {
  /** Marks a dispatch completed on the board, or removes the mark; the orchestration runtime is not touched. */
  setCompleted: (dispatchId: string, completed: boolean) => void
  /** Records the user's acceptance of a dispatch that waited on review or a reply, or removes it; the worker is not woken. */
  setAccepted: (dispatchId: string, accepted: boolean) => void
  /** Runs what an offer's button does. */
  act: (dispatchId: string, offer: BoardManualOffer) => void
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
    case 'awaiting':
      return translate(
        'orchestrationBoard.manual.toast.awaiting',
        'This dispatch waits on review or a reply; accept it instead of marking it.'
      )
    case 'unknown':
      return translate(
        'orchestrationBoard.manual.toast.unknown',
        'This dispatch record could not be found.'
      )
  }
}

function acceptFailureMessage(reason: SessionRelationAcceptBlock): string {
  switch (reason) {
    case 'pending':
    case 'running':
    case 'question':
      return translate(
        'orchestrationBoard.accept.toast.notSettled',
        'This dispatch is still open, so there is nothing to accept yet.'
      )
    case 'not_awaiting':
    case 'failed':
      return translate(
        'orchestrationBoard.accept.toast.notAwaiting',
        'This dispatch does not wait on review or a reply, so it cannot be accepted.'
      )
    case 'remote':
      return translate(
        'orchestrationBoard.accept.toast.remote',
        'This dispatch runs on a paired server; accepting it is not supported yet.'
      )
    case 'unknown':
      return translate(
        'orchestrationBoard.manual.toast.unknown',
        'This dispatch record could not be found.'
      )
  }
}

/** Runs what an offer's button does with the given setters; blocked and empty offers do nothing. */
export function actOnBoardOffer(
  setters: Pick<OrchestrationBoardManualActions, 'setCompleted' | 'setAccepted'>,
  dispatchId: string,
  offer: BoardManualOffer
): void {
  if (offer.kind === 'accept' || offer.kind === 'unaccept') {
    setters.setAccepted(dispatchId, offer.kind === 'accept')
  } else if (offer.kind === 'mark' || offer.kind === 'unmark') {
    setters.setCompleted(dispatchId, offer.kind === 'mark')
  }
}

/** Manual actions built from plain setters, for fixtures and tests. */
export function boardManualActionsFrom(
  setters: Partial<Pick<OrchestrationBoardManualActions, 'setCompleted' | 'setAccepted'>>,
  busy: ReadonlySet<string> = new Set()
): OrchestrationBoardManualActions {
  const setCompleted = setters.setCompleted ?? (() => {})
  const setAccepted = setters.setAccepted ?? (() => {})
  return {
    setCompleted,
    setAccepted,
    act: (dispatchId, offer) => actOnBoardOffer({ setCompleted, setAccepted }, dispatchId, offer),
    busy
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

  const setAccepted = useCallback(
    (dispatchId: string, accepted: boolean): void => {
      setBusy((current) => new Set(current).add(dispatchId))
      void window.api.aiVault
        .acceptSessionRelationDispatch({ dispatchId, accepted })
        .then((result) => {
          if (!result.ok) {
            toast.error(acceptFailureMessage(result.reason))
            return
          }
          if (!accepted) {
            toast.success(translate('orchestrationBoard.accept.toast.undone', 'Acceptance removed'))
          } else if (result.acceptance?.kind === 'answered') {
            toast.success(
              translate('orchestrationBoard.accept.toast.answered', 'Marked as answered')
            )
          } else {
            toast.success(translate('orchestrationBoard.accept.toast.accepted', 'Accepted'))
          }
        })
        .catch((error: unknown) => {
          console.warn('[orchestration-board] could not save the acceptance:', error)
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

  const act = useCallback(
    (dispatchId: string, offer: BoardManualOffer): void =>
      actOnBoardOffer({ setCompleted, setAccepted }, dispatchId, offer),
    [setAccepted, setCompleted]
  )

  return { setCompleted, setAccepted, act, busy }
}
