import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardManualMark } from './orchestration-board-model'
import { boardManualPreviousLabel, formatBoardMarkedAt } from './orchestration-board-manual'

/** The small "Manual" tag beside a status a person set on the board. */
export function BoardManualTag({
  manual,
  className
}: {
  manual: BoardManualMark
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      title={t(
        'orchestrationBoard.manual.tagTitle',
        'Marked as completed by hand on {{time}} (was: {{previous}})',
        {
          time: formatBoardMarkedAt(manual.markedAt),
          previous: boardManualPreviousLabel(manual, t)
        }
      )}
      className={cn(
        'shrink-0 rounded border border-border px-1 py-px text-3xs leading-none font-semibold text-muted-foreground',
        className
      )}
    >
      {t('orchestrationBoard.manual.tag', 'Manual')}
    </span>
  )
}
