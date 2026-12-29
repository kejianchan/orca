import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { BotItemStatusIcon } from '@/components/bots/items/status/BotItemStatusIcon'
import type { BoardNode } from './orchestration-board-model'
import type { BoardWorkerHint } from './orchestration-board-worker-hint'
import { boardItemStatusLabel, boardNodeItems } from './orchestration-board-items'

/** The worker's own agent status on a card's status line, e.g. "Working · no activity for 6 min". */
export function BoardNodeWorkerHint({ hint }: { hint: BoardWorkerHint }): React.JSX.Element {
  return (
    <>
      <span aria-hidden>·</span>
      <span
        className={cn('min-w-0 truncate', hint.warn && 'text-status-warning-text')}
        title={hint.text}
      >
        {hint.text}
      </span>
    </>
  )
}

/** The first linked item's number and status on a card's title line; the drawer lists them all. */
export function BoardNodeItemChip({ node }: { node: BoardNode }): React.JSX.Element | null {
  const t = useTranslate()
  const items = boardNodeItems(node)
  const [first] = items
  if (!first) {
    return null
  }
  const more = items.length - 1
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-px text-3xs font-semibold text-muted-foreground"
      title={`#${first.number} ${first.title} · ${boardItemStatusLabel(first.status, t)}`}
    >
      <BotItemStatusIcon status={first.status} />#{first.number}
      {more > 0 ? <span>+{more}</span> : null}
    </span>
  )
}
