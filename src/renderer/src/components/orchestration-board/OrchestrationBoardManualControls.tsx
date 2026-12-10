import { CircleCheck, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'
import {
  boardManualOffer,
  boardOfferLabel,
  type BoardManualOffer,
  type BoardOfferFacts
} from './orchestration-board-manual'
import type { OrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'

const isUndo = (offer: BoardManualOffer): boolean =>
  offer.kind === 'unaccept' || offer.kind === 'unmark'

/** What the button does, shown under it in the drawer. */
function offerNote(offer: Exclude<BoardManualOffer, { kind: 'none' }>, t: Translate): string {
  switch (offer.kind) {
    case 'blocked':
      return offer.reason
    case 'accept':
    case 'unaccept':
      return t(
        'orchestrationBoard.accept.note',
        "Records the user's decision on this dispatch. The worker is not notified or woken; to give it more work, have the main session send it a follow-up."
      )
    case 'mark':
    case 'unmark':
      return t(
        'orchestrationBoard.manual.note',
        'Changes only what this board shows. The orchestration task keeps its state, and the main session is not notified or re-dispatched.'
      )
  }
}

/** The drawer's accept / mark / undo for the latest dispatch, with what it does or why it is unavailable. */
export function BoardManualPanel({
  dispatchId,
  facts,
  manualActions
}: {
  dispatchId: string
  facts: BoardOfferFacts
  manualActions: OrchestrationBoardManualActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const offer = boardManualOffer(facts, t)
  if (offer.kind === 'none') {
    return null
  }
  const busy = manualActions.busy.has(dispatchId)
  const Icon = isUndo(offer) ? Undo2 : CircleCheck
  return (
    <div className="mt-5">
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={busy || offer.kind === 'blocked'}
        onClick={() => manualActions.act(dispatchId, offer)}
      >
        <Icon aria-hidden />
        {boardOfferLabel(offer, t)}
      </Button>
      <p className="mt-1 text-2xs text-muted-foreground">{offerNote(offer, t)}</p>
    </div>
  )
}

/** The per-row accept / mark / undo icon in the dispatch history; a disabled mark shows its reason on hover. */
export function DispatchManualButton({
  offer,
  busy,
  onAct
}: {
  offer: BoardManualOffer
  busy: boolean
  onAct: (offer: BoardManualOffer) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (offer.kind === 'none') {
    return null
  }
  const label = boardOfferLabel(offer, t)
  const Icon = isUndo(offer) ? Undo2 : CircleCheck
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
        onClick={() => onAct(offer)}
      >
        <Icon className="size-3" aria-hidden />
      </Button>
    </span>
  )
}
