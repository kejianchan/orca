import type { PersistedUIState } from '../../../../../shared/orca-profiles/persisted-ui-state-types'
import type { TopLevelView } from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { sanitizeHydratedActiveView } from './ui-slice-hydration-sanitizers'

/** Startup restores the persisted view; a 'sync' broadcast keeps this window's own view. */
export function resolveHydratedActiveView(
  source: 'startup' | 'startup-fallback' | 'sync',
  currentView: TopLevelView,
  persistedView: PersistedUIState['activeView'],
  settings: GlobalSettings | null | undefined
): TopLevelView {
  if (source === 'sync') {
    return currentView
  }
  // Unknown settings leave the board allowed; the shell judges it once they load.
  return sanitizeHydratedActiveView(
    persistedView,
    undefined,
    settings ? settings.experimentalSessionManager === true : true
  )
}
