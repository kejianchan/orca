import React from 'react'
import { Network } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import type { AppState } from '@/store/types'
import { useTranslate } from '@/i18n/use-translate'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'
import { navigateFromRail } from './app-rail-navigation'

type OrchestrationBoardRailState = 'hidden' | 'shown' | 'active'

/** One primitive for the rail to subscribe to: hidden while the experiment is off. */
export function selectOrchestrationBoardRail(
  state: Pick<AppState, 'settings' | 'activeView'>
): OrchestrationBoardRailState {
  if (state.settings?.experimentalSessionManager !== true) {
    return 'hidden'
  }
  return state.activeView === 'orchestrationBoard' ? 'active' : 'shown'
}

/** `slots` is the rail space the button takes, so the rail folds destinations around it. */
export function useBoardRail(): { shown: boolean; active: boolean; slots: number } {
  const rail = useAppStoreFields(['settings', 'activeView'] as const, selectOrchestrationBoardRail)
  return { shown: rail !== 'hidden', active: rail === 'active', slots: rail === 'hidden' ? 0 : 1 }
}

/** Opens the experimental Orchestration Board; the rail shows it only while that experiment is on. */
export function OrchestrationBoardRailButton({
  tabStop
}: {
  tabStop: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { shown, active } = useBoardRail()
  if (!shown) {
    return null
  }
  const label = t('orchestrationBoard.title', 'Orchestration Board')
  return (
    <RailItem tooltip={label}>
      <AppRailButton
        itemId="orchestrationBoard"
        icon={
          <Network size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
        }
        label={label}
        active={active}
        tabStop={tabStop}
        onClick={() =>
          navigateFromRail(() => {
            const state = useAppStore.getState()
            if (state.activeView === 'settings') {
              state.closeSettingsPage()
            }
            if (useAppStore.getState().activeView !== 'orchestrationBoard') {
              useAppStore.getState().openOrchestrationBoardPage()
            }
          })
        }
      />
    </RailItem>
  )
}
