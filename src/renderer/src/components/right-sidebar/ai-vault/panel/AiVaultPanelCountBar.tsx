import { useTranslate } from '@/i18n/use-translate'
import type {
  AiVaultSearchSort,
  AiVaultSort
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { aiVaultBrowseSortMenu, aiVaultSearchSortMenu } from '../scope/ai-vault-sort-options'
import {
  aiVaultResultCountLabel,
  AiVaultSessionListBar,
  aiVaultSessionCountLabel
} from '../session-list/AiVaultSessionListBar'

/** The count and sort bar above the list; in relation-tree mode `treeCountLabel` replaces the list counts and an empty tree hides it. */
export function AiVaultPanelCountBar({
  searching,
  shown,
  loaded,
  sort,
  searchSort,
  onSortChange,
  onSearchSortChange,
  treeCountLabel,
  treeEmpty
}: {
  searching: boolean
  shown: number
  loaded: number
  sort: AiVaultSort
  searchSort: AiVaultSearchSort
  onSortChange: (sort: AiVaultSort) => void
  onSearchSortChange: (sort: AiVaultSearchSort) => void
  treeCountLabel: string | null
  treeEmpty: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (treeEmpty) {
    return null
  }
  if (searching) {
    return shown > 0 ? (
      <AiVaultSessionListBar
        label={treeCountLabel ?? aiVaultResultCountLabel(shown, t)}
        value={searchSort}
        menu={aiVaultSearchSortMenu(t)}
        onChange={onSearchSortChange}
      />
    ) : null
  }
  return loaded > 0 ? (
    <AiVaultSessionListBar
      label={treeCountLabel ?? aiVaultSessionCountLabel(shown, loaded, t)}
      value={sort}
      menu={aiVaultBrowseSortMenu(t)}
      onChange={onSortChange}
    />
  ) : null
}
