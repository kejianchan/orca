import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PluginDeclarativeProps } from '../../../../../shared/plugins/declarative/plugin-declarative-catalog'

const BAR = {
  done: 'bg-status-success',
  current: 'bg-status-info',
  // Not `border`: it all but disappears on a muted surface, most of all in dark mode.
  pending: 'bg-muted-foreground/25'
} as const

const WORDS = {
  done: 'text-status-success',
  current: 'font-semibold text-foreground',
  pending: 'text-muted-foreground'
} as const

/** Equal-width stages, display only. Spans, so it stays valid inside a pressable ListItem. */
export function PluginDeclarativeSteps({
  props
}: {
  props: PluginDeclarativeProps<'Steps'>
}): React.JSX.Element {
  const t = useTranslate()
  const spoken = {
    done: t('auto.components.plugins.declarative.Steps.done', 'Done'),
    current: t('auto.components.plugins.declarative.Steps.current', 'Current'),
    pending: t('auto.components.plugins.declarative.Steps.pending', 'Not started')
  }
  return (
    <span role="list" aria-label={props.label} className="flex w-full min-w-0 gap-2">
      {props.steps.map((step) => (
        <span
          key={step.key}
          role="listitem"
          aria-current={step.status === 'current' ? 'step' : undefined}
          className="relative flex min-w-0 flex-1 basis-0 flex-col gap-1.5"
        >
          <span aria-hidden className={cn('h-1 rounded-full', BAR[step.status])} />
          <span className={cn('text-xs break-words', WORDS[step.status])}>
            {step.status === 'done' ? <span aria-hidden>✓ </span> : null}
            {step.label}
            <span className="sr-only">, {spoken[step.status]}</span>
          </span>
        </span>
      ))}
    </span>
  )
}
