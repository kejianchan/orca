import { ClipboardList, FolderTree, SquareTerminal, Workflow } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { BotAvatar } from '../bots/BotAvatar'
import type { BoardDispatcher, BoardDispatcherKey } from './orchestration-board-workspace-groups'
import type { OrchestrationBoardView } from './use-orchestration-board-fold-prefs'

const CHIP_CLASS =
  'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function chipState(on: boolean): string {
  return on
    ? 'border-foreground/30 bg-accent text-foreground'
    : 'border-border text-muted-foreground hover:bg-accent/60'
}

/** Whose workers the workspace view lists: everyone's, one bot's, or terminal main sessions'. */
export function BoardDispatcherFilter({
  dispatchers,
  selected,
  onSelect
}: {
  dispatchers: readonly BoardDispatcher[]
  selected: BoardDispatcherKey | null
  onSelect: (key: BoardDispatcherKey | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="group"
      aria-label={t('orchestrationBoard.dispatcher.label', 'Dispatched by')}
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-1 border-b border-border py-1.5',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <span className="mr-1 text-2xs text-muted-foreground">
        {t('orchestrationBoard.dispatcher.label', 'Dispatched by')}
      </span>
      <button
        type="button"
        aria-pressed={selected === null}
        onClick={() => onSelect(null)}
        className={cn(CHIP_CLASS, chipState(selected === null))}
      >
        {t('orchestrationBoard.dispatcher.all', 'All')}
      </button>
      {dispatchers.map((dispatcher) => {
        const on = selected === dispatcher.key
        return (
          <button
            key={dispatcher.key}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(on ? null : dispatcher.key)}
            className={cn(CHIP_CLASS, chipState(on))}
          >
            {dispatcher.bot ? (
              <BotAvatar bot={dispatcher.bot} className="size-3.5 rounded-sm border-0 text-[8px]" />
            ) : (
              <SquareTerminal className="size-3" aria-hidden />
            )}
            {dispatcher.bot
              ? dispatcher.bot.name
              : t('orchestrationBoard.dispatcher.terminal', 'Terminal main sessions')}
            <span className="text-muted-foreground">{dispatcher.workers}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Switches the board between dispatch trees, workers grouped by workspace, and review checklists. */
export function BoardViewToggle({
  view,
  onChange
}: {
  view: OrchestrationBoardView
  onChange: (view: OrchestrationBoardView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const options = [
    {
      value: 'dispatch',
      Icon: Workflow,
      label: t('orchestrationBoard.view.dispatch', 'By dispatch')
    },
    {
      value: 'workspace',
      Icon: FolderTree,
      label: t('orchestrationBoard.view.workspace', 'By workspace')
    },
    {
      value: 'review',
      Icon: ClipboardList,
      label: t('orchestrationBoard.view.review', 'Review checklists')
    }
  ] as const
  return (
    <div
      role="group"
      aria-label={t('orchestrationBoard.view.label', 'Group sessions')}
      className="flex h-7 shrink-0 items-center rounded-md border border-border p-0.5"
    >
      {options.map(({ value, Icon, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={cn(
            'inline-flex h-full cursor-pointer items-center gap-1 rounded px-2 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            view === value
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Icon className="size-3" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}
