import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { SessionHookBlock } from '../../../../shared/session-relations/session-hook-block'
import { hookBlockTagText, hookBlockTooltip } from './orchestration-board-hook-block'

/** The small "Input blocked" tag on a session whose input a hook blocked. */
export function BoardHookBlockTag({
  block,
  className
}: {
  block: SessionHookBlock
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      title={hookBlockTooltip(block, t)}
      className={cn(
        'shrink-0 rounded border border-status-warning-border bg-status-warning-background px-1 py-px text-3xs leading-none font-semibold text-status-warning-text',
        className
      )}
    >
      {hookBlockTagText(block, t)}
    </span>
  )
}
