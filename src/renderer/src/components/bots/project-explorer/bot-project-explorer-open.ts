import { useAppStore } from '@/store'
import { useBotProjectExplorerStore } from './bot-project-explorer-store'

export const BOT_PROJECT_EXPLORER_TAB = 'bot-project-explorer' as const

/** Shows the bot's Project explorer tab opened down to `path`. */
export function openBotProjectExplorerAt(botId: string, path: string): void {
  useBotProjectExplorerStore.getState().requestReveal(botId, path)
  useAppStore.getState().setRightSidebarTab(BOT_PROJECT_EXPLORER_TAB)
}
