import { ClipboardList, Workflow } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { OrchestrationBoardView } from './use-orchestration-board-fold-prefs'

/** Switches the board between dispatch trees and review checklists. */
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
