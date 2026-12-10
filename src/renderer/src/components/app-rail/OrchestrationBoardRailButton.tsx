import React from 'react'
import { Network } from 'lucide-react'
import { useAppStore } from '@/store/index'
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

/** Opens the experimental Orchestration Board; the rail shows it only while that experiment is on. */
export function OrchestrationBoardRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const active = useAppStore((s) => s.activeView === 'orchestrationBoard')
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
