import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { BotAvatar } from '../bots/avatars/BotAvatar'
import type { Bot } from '../../../../shared/bot-types'
import {
  BOARD_STATUSES,
  boardAgentLabel,
  boardNodeBot,
  boardRootTitle,
  type BoardRoot
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE } from './orchestration-board-status'
import { formatBoardAgo } from './orchestration-board-format'
import { isBoardRootAllSettled } from './orchestration-board-fold'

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
        {root.node.coordinatorChat?.cleared ? (
          <span
            className="shrink-0 rounded bg-muted px-1.5 py-px text-3xs text-muted-foreground"
            title={t(
              'orchestrationBoard.roots.clearedHint',
              'This chat was cleared later; its newer conversation is listed separately'
            )}
          >
            {t('orchestrationBoard.roots.cleared', 'Cleared')}
          </span>
        ) : null}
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

const NO_OPEN_CHANGE = (): void => {}

const HEADING_CLASS =
  'px-3.5 pt-3.5 pb-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase'

function Group({
  heading,
  roots,
  bots,
  selectedId,
  now,
  onSelect,
  fold
}: {
  heading: string
  roots: readonly BoardRoot[]
  bots: readonly Bot[]
  selectedId: string | null
  now: number
  onSelect: (id: string) => void
  /** A group the person can fold; its open state is remembered by the caller. */
  fold?: { open: boolean; onOpenChange: (open: boolean) => void }
}): React.JSX.Element | null {
  if (roots.length === 0) {
    return null
  }
  const open = fold ? fold.open : true
  return (
    <section>
      {fold ? (
        <h2>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => fold.onOpenChange(!open)}
            className={cn(
              HEADING_CLASS,
              'flex w-full cursor-pointer items-center gap-1 text-left hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
            )}
          >
            {open ? (
              <ChevronDown className="size-3" aria-hidden />
            ) : (
              <ChevronRight className="size-3" aria-hidden />
            )}
            {heading}
          </button>
        </h2>
      ) : (
        <h2 className={HEADING_CLASS}>{heading}</h2>
      )}
      {open
        ? roots.map((root) => (
            <RootItem
              key={root.node.id}
              root={root}
              bots={bots}
              selected={root.node.id === selectedId}
              now={now}
              onSelect={onSelect}
            />
          ))
        : null}
    </section>
  )
}

/**
 * Main sessions, newest first: the last 24 hours, then those only the permanent records still remember. With
 * completed work hidden, main sessions whose workers have all settled move to a foldable group at the bottom.
 */
export function OrchestrationBoardRootList({
  roots,
  selectedId,
  now,
  foldDone = false,
  doneOpen = false,
  onDoneOpenChange = NO_OPEN_CHANGE,
  onSelect
}: {
  roots: readonly BoardRoot[]
  selectedId: string | null
  now: number
  /** Move main sessions whose workers have all settled into the foldable group. */
  foldDone?: boolean
  doneOpen?: boolean
  onDoneOpenChange?: (open: boolean) => void
  onSelect: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  // With bots off there is no catalog to name a Home by; the roots keep their plain titles.
  const bots = useBots(useBotsEnabled())
  const done = foldDone ? roots.filter(isBoardRootAllSettled) : []
  const doneIds = new Set(done.map((root) => root.node.id))
  const active = roots.filter((root) => !doneIds.has(root.node.id))
  return (
    <nav
      aria-label={t('orchestrationBoard.roots.heading', 'Orchestrations')}
      className="scrollbar-sleek min-h-0 overflow-y-auto border-r border-border"
    >
      <Group
        heading={t('orchestrationBoard.roots.recent', 'Last 24 hours')}
        roots={active.filter((root) => root.group === 'recent')}
        bots={bots}
        selectedId={selectedId}
        now={now}
        onSelect={onSelect}
      />
      <Group
        heading={t('orchestrationBoard.roots.older', 'Earlier · records only')}
        roots={active.filter((root) => root.group === 'older')}
        bots={bots}
        selectedId={selectedId}
        now={now}
        onSelect={onSelect}
      />
      <Group
        heading={t('orchestrationBoard.roots.allDone', 'All ended ({{count}})', {
          count: done.length
        })}
        roots={done}
        bots={bots}
        selectedId={selectedId}
        now={now}
        onSelect={onSelect}
        fold={{ open: doneOpen, onOpenChange: onDoneOpenChange }}
      />
    </nav>
  )
}
