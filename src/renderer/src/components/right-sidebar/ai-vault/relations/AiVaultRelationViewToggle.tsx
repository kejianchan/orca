import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'

export type AiVaultRelationMode = 'list' | 'tree'

/** List / Relation tree switch, shown only where the experiment is on. */
export function AiVaultRelationViewToggle({
  mode,
  onModeChange
}: {
  mode: AiVaultRelationMode
  onModeChange: (mode: AiVaultRelationMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const listLabel = t('relationTree.list', 'List')
  const treeLabel = t('relationTree.tree', 'Relation tree')
  return (
    <ToggleGroup
      type="single"
      value={mode}
      onValueChange={(value) => {
        if (value === 'list' || value === 'tree') {
          onModeChange(value)
        }
      }}
      variant="segmented-card"
      aria-label={t('relationTree.viewAriaLabel', 'Session History view')}
    >
      <ToggleGroupItem value="list" title={listLabel}>
        <span className="min-w-0 truncate">{listLabel}</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="tree" title={treeLabel}>
        <span className="min-w-0 truncate">{treeLabel}</span>
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
