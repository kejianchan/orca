import { useEffect, useRef } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import AiVaultPanel from './AiVaultPanel'
import type { AiVaultPanelHandle } from '../scope/ai-vault-panel-handle'
import { useAiVaultSearchFocusRequest } from '../search/use-ai-vault-search-focus-request'

/** Only the sidebar takes Settings' focus request, so other hosts never widen to All. */
export default function AiVaultSidebarPanel({
  focusSearch,
  onFocusSearchHandled
}: {
  focusSearch: boolean
  onFocusSearchHandled: () => void
}): React.JSX.Element {
  const panelRef = useRef<AiVaultPanelHandle>(null)
  useAiVaultSearchFocusRequest(() => panelRef.current?.focusSearch('all'))
  useEffect(() => {
    if (focusSearch) {
      panelRef.current?.focusSearch()
      onFocusSearchHandled()
    }
  }, [focusSearch, onFocusSearchHandled])
  const openBoard = useAppStoreKey('settings', (settings) =>
    settings?.experimentalSessionManager === true
      ? appStoreActions.openOrchestrationBoardPage
      : undefined
  )
  return <AiVaultPanel ref={panelRef} insetGroupScrollbar onOpenOrchestrationBoard={openBoard} />
}
