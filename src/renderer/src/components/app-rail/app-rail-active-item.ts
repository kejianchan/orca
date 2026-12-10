import type { AppRailItemId } from './AppRailButton'
import type { AppRailDestinationId } from './app-rail-destinations'

/** The rail item that stands for the page in front; a destination folded into More lights More. */
export function railActiveItem(state: {
  workspacesActive: boolean
  activityActive: boolean
  orchestrationBoardActive: boolean
  settingsActive: boolean
  /** The open destination page, when it is one the rail shows at all. */
  currentDestination: AppRailDestinationId | null
  railDestinations: readonly AppRailDestinationId[]
}): AppRailItemId | null {
  if (state.workspacesActive) {
    return 'workspaces'
  }
  if (state.activityActive) {
    return 'activity'
  }
  if (state.orchestrationBoardActive) {
    return 'orchestrationBoard'
  }
  if (state.currentDestination) {
    return state.railDestinations.includes(state.currentDestination)
      ? state.currentDestination
      : 'more'
  }
  return state.settingsActive ? 'account' : null
}
