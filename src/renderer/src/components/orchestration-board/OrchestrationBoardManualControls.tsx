import { CircleCheck, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardManualBlock, BoardManualMark } from './orchestration-board-model'
import { boardManualOffer, type BoardManualOffer } from './orchestration-board-manual'
import type { OrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'

/** The drawer's "mark as completed" / undo for the latest dispatch, with what it does or why it is unavailable. */
export function BoardManualPanel({
  dispatchId,
  manual,
  block,
  manualActions
}: {
  dispatchId: string
  manual: BoardManualMark | null
  block: BoardManualBlock
  manualActions: OrchestrationBoardManualActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const offer = boardManualOffer(manual, block, t)
  if (offer.kind === 'none') {
    return null
  }
  const busy = manualActions.busy.has(dispatchId)
  return (
    <div className="mt-5">
      {offer.kind === 'unmark' ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => manualActions.setCompleted(dispatchId, false)}
        >
          <Undo2 aria-hidden />
          {t('orchestrationBoard.manual.unmark', 'Undo manual mark')}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || offer.kind === 'blocked'}
          onClick={() => manualActions.setCompleted(dispatchId, true)}
        >
          <CircleCheck aria-hidden />
          {t('orchestrationBoard.manual.mark', 'Mark as completed')}
        </Button>
      )}
      <p className="mt-1 text-2xs text-muted-foreground">
        {offer.kind === 'blocked'
          ? offer.reason
          : t(
              'orchestrationBoard.manual.note',
              'Changes only what this board shows. The orchestration task keeps its state, and the main session is not notified or re-dispatched.'
            )}
      </p>
    </div>
  )
}

/** The per-row mark/undo icon in the dispatch history; a disabled mark shows its reason on hover. */
export function DispatchManualButton({
  offer,
  busy,
  onSet
}: {
  offer: BoardManualOffer
  busy: boolean
  onSet: (completed: boolean) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (offer.kind === 'none') {
    return null
  }
  if (offer.kind === 'unmark') {
    const label = t('orchestrationBoard.manual.unmark', 'Undo manual mark')
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={busy}
        title={label}
        aria-label={label}
        onClick={() => onSet(false)}
      >
        <Undo2 className="size-3" aria-hidden />
      </Button>
    )
  }
  const label = t('orchestrationBoard.manual.mark', 'Mark as completed')
  const blocked = offer.kind === 'blocked'
  return (
    // A disabled button gets no hover, so the wrapper carries the reason.
    <span title={blocked ? offer.reason : label} className="inline-flex shrink-0">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={busy || blocked}
        aria-label={blocked ? `${label}: ${offer.reason}` : label}
        onClick={() => onSet(true)}
      >
        <CircleCheck className="size-3" aria-hidden />
      </Button>
    </span>
  )
}
