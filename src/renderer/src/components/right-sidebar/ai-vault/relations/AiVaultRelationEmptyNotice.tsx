import { useTranslate } from '@/i18n/use-translate'
import { EmptyState } from '../session-list/AiVaultSessionListStates'
import type { RelationTreeEmptyState } from './session-relation-tree'

/** The tree's own empty copy, so it never reads as the list being empty. */
export function AiVaultRelationEmptyNotice({
  state
}: {
  state: RelationTreeEmptyState
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="min-h-0 flex-1">
      <EmptyState
        title={
          state === 'no-records'
            ? t(
                'relationTree.empty.noRecords',
                'No orchestration records yet: sessions dispatched through Orca orchestration appear here'
              )
            : t('relationTree.empty.noMatch', 'No matching orchestrated sessions')
        }
      />
    </div>
  )
}
