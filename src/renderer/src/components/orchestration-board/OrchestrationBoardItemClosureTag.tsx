import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardItemClosure } from './orchestration-board-model'
import { boardItemClosureTagLabel, boardItemClosureText } from './orchestration-board-item-closure'

/** The small "Item done" tag beside a status closed linked items set; dashed so it reads apart from "Manual". */
export function BoardItemClosureTag({
  closure,
  className
}: {
  closure: BoardItemClosure
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span
      title={boardItemClosureText(closure, t)}
      className={cn(
        'shrink-0 rounded border border-dashed border-border px-1 py-px text-3xs leading-none font-semibold text-muted-foreground',
        className
      )}
    >
      {boardItemClosureTagLabel(closure, t)}
    </span>
  )
}
