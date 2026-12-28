import { useTranslate } from '@/i18n/use-translate'

/** Beside a handed-on dispatch the owner asked to change. */
export function BoardChangesTag(): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="shrink-0 rounded border border-border px-1 py-px text-3xs leading-none font-semibold whitespace-nowrap text-muted-foreground">
      {t('orchestrationBoard.changesTag', 'Needs changes')}
    </span>
  )
}
