import { TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { BotAvatar } from '../bots/BotAvatar'
import type { Bot } from '../../../../shared/bot-types'
import {
  BOARD_STATUSES,
  boardAgentLabel,
  boardNodeBot,
  boardRootTitle,
  type BoardRoot,
  type BoardRootGroup
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE } from './orchestration-board-status'
import { formatBoardAgo } from './orchestration-board-format'

function RootItem({
  root,
  bots,
  selected,
  now,
  onSelect
}: {
  root: BoardRoot
  bots: readonly Bot[]
  selected: boolean
  now: number
  onSelect: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  // Every bot's Home is titled "Home"; the bot behind it is what tells two orchestrations apart.
  const bot = boardNodeBot(root.node, bots)
  const title = boardRootTitle(root.node, bot)
  return (
    <button
      type="button"
      onClick={() => onSelect(root.node.id)}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'block w-full cursor-pointer border-l-2 px-3.5 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
        selected ? 'border-l-foreground bg-accent' : 'border-l-transparent'
      )}
    >
      <span className="flex items-center gap-1.5">
        {bot ? <BotAvatar bot={bot} className="size-4 rounded-sm border-0 text-[9px]" /> : null}
        <span className="shrink-0 rounded bg-muted px-1.5 py-px text-3xs font-semibold text-muted-foreground uppercase">
          {boardAgentLabel(root.node.agent)}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={title}>
          {title}
        </span>
        {root.attention > 0 ? (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-agent-question-text"
            title={t('orchestrationBoard.roots.attention', '{{count}} need attention', {
              count: root.attention
            })}
          >
            <TriangleAlert className="size-3" aria-hidden />
            {root.attention}
          </span>
        ) : null}
      </span>
      <span className="mt-0.5 flex gap-2 text-2xs text-muted-foreground">
        <span>
          {t('orchestrationBoard.roots.children', '{{count}} sub-sessions', {
            count: root.descendantCount
          })}
        </span>
        <span>{formatBoardAgo(root.lastActivityAt, now)}</span>
      </span>
      {root.descendantCount > 0 ? (
        <span aria-hidden className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-border">
          {BOARD_STATUSES.map((status) =>
            root.counts[status] > 0 ? (
              <span
                key={status}
                className={cn('block h-full', BOARD_STATUS_STYLE[status].bar)}
                style={{ width: `${(root.counts[status] / root.descendantCount) * 100}%` }}
              />
            ) : null
          )}
        </span>
      ) : null}
    </button>
  )
}

function Group({
  group,
  roots,
  bots,
  selectedId,
  now,
  onSelect
}: {
  group: BoardRootGroup
  roots: readonly BoardRoot[]
  bots: readonly Bot[]
  selectedId: string | null
  now: number
  onSelect: (id: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (roots.length === 0) {
    return null
  }
  return (
    <section>
      <h2 className="px-3.5 pt-3.5 pb-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {group === 'recent'
          ? t('orchestrationBoard.roots.recent', 'Last 24 hours')
          : t('orchestrationBoard.roots.older', 'Earlier · records only')}
      </h2>
      {roots.map((root) => (
        <RootItem
          key={root.node.id}
          root={root}
          bots={bots}
          selected={root.node.id === selectedId}
          now={now}
          onSelect={onSelect}
        />
      ))}
    </section>
  )
}

/** Main sessions, newest first: the last 24 hours, then those only the permanent records still remember. */
export function OrchestrationBoardRootList({
  roots,
  selectedId,
  now,
  onSelect
}: {
  roots: readonly BoardRoot[]
  selectedId: string | null
  now: number
  onSelect: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  // With bots off there is no catalog to name a Home by; the roots keep their plain titles.
  const bots = useBots(useBotsEnabled())
  return (
    <nav
      aria-label={t('orchestrationBoard.roots.heading', 'Orchestrations')}
      className="scrollbar-sleek min-h-0 overflow-y-auto border-r border-border"
    >
      <Group
        group="recent"
        roots={roots.filter((root) => root.group === 'recent')}
        bots={bots}
        selectedId={selectedId}
        now={now}
        onSelect={onSelect}
      />
      <Group
        group="older"
        roots={roots.filter((root) => root.group === 'older')}
        bots={bots}
        selectedId={selectedId}
        now={now}
        onSelect={onSelect}
      />
    </nav>
  )
}
