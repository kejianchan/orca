import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { BotItemStatusIcon } from '@/components/bots/items/status/BotItemStatusIcon'
import type { BoardNode } from './orchestration-board-model'
import { boardWorkerHint } from './orchestration-board-worker-hint'
import { boardItemStatusLabel, boardNodeItems, openBoardItem } from './orchestration-board-items'
import { formatBoardAgo } from './orchestration-board-format'

function FactSection({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** The worker's live agent status and its last progress note; only while its dispatch may still have a worker. */
export function BoardDrawerWorkerStatus({
  node,
  now
}: {
  node: BoardNode
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  const hint = boardWorkerHint(node, now, t)
  const worker = node.latest?.worker
  if (!hint || !worker) {
    return null
  }
  return (
    <FactSection title={t('orchestrationBoard.drawer.worker', 'Worker right now')}>
      <p className={cn('text-xs', hint.warn && 'text-status-warning-text')}>{hint.text}</p>
      {worker.progressNote ? (
        <p className="mt-1.5 rounded-md bg-muted/50 px-2.5 py-2 text-xs break-words whitespace-pre-wrap">
          <span className="text-muted-foreground">
            {t('orchestrationBoard.drawer.progressNote', 'Latest progress')}
            {worker.progressUpdatedAt ? ` · ${formatBoardAgo(worker.progressUpdatedAt, now)}` : ''}
          </span>
          <span className="mt-0.5 block">{worker.progressNote}</span>
        </p>
      ) : null}
    </FactSection>
  )
}

/** Every bot item the dispatch works for; a click leaves the board for that item. */
export function BoardDrawerItems({ node }: { node: BoardNode }): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useBots(useBotsEnabled())
  const items = boardNodeItems(node)
  if (items.length === 0) {
    return null
  }
  return (
    <FactSection title={t('orchestrationBoard.drawer.items', 'Linked items')}>
      <ul className="flex flex-col gap-1">
        {items.map((item) => (
          <li key={item.uid}>
            <button
              type="button"
              onClick={() => openBoardItem(item, bots)}
              title={t('orchestrationBoard.item.open', 'Open item #{{number}}', {
                number: item.number
              })}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1 text-left text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <BotItemStatusIcon status={item.status} />
              <span className="shrink-0 font-mono text-muted-foreground">#{item.number}</span>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <span className="shrink-0 text-2xs text-muted-foreground">
                {boardItemStatusLabel(item.status, t)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </FactSection>
  )
}
