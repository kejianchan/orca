import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardAcceptance } from './orchestration-board-derive'
import { boardAcceptanceTagLabel, boardAcceptanceText } from './orchestration-board-manual'
import { BOARD_STATUS_STYLE } from './orchestration-board-status'

/**
 * The "Accepted · <time>" / "Answered · <time>" tag beside a dispatch the user formally accepted. Tinted with the
 * completed colour so it reads apart from the plain "Manual" tag and the dashed "Item done" one.
 */
export function BoardAcceptanceTag({
  acceptance,
  className
}: {
  acceptance: BoardAcceptance
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      title={boardAcceptanceText(acceptance, t)}
      className={cn(
        'shrink-0 rounded border border-current px-1 py-px text-3xs leading-none font-semibold whitespace-nowrap',
        BOARD_STATUS_STYLE.completed.text,
        className
      )}
    >
      {boardAcceptanceTagLabel(acceptance, t)}
    </span>
  )
}
