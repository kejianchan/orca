import { CircleHelp, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardNode } from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardNodeNotice } from './orchestration-board-status'

/** A card's one reason to look at it: a sentence for an orphaned worker, a tinted chip for the rest. */
export function BoardNodeNotice({
  node,
  className
}: {
  node: BoardNode
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const notice = boardNodeNotice(node, t)
  if (!notice || !node.status) {
    return null
  }
  if (node.orphaned) {
    return (
      <span
        className={cn(
          'line-clamp-2 w-full text-2xs',
          BOARD_STATUS_STYLE[node.status].text,
          className
        )}
        title={notice}
      >
        {notice}
      </span>
    )
  }
  const Icon = node.openReview ? TriangleAlert : CircleHelp
  return (
    <span className={cn('flex w-full', className)} title={notice}>
      <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-status-warning/40 bg-status-warning/10 px-1.5 py-0.5 text-2xs font-medium text-status-warning-text">
        <Icon className="size-3 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">{notice}</span>
      </span>
    </span>
  )
}
