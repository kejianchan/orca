import { describe, expect, it } from 'vitest'
import { arrangeActivityItems } from './activity-bar-arrangement'
import { getDefaultRightSidebarActivityItems } from './right-sidebar-default-activity-items'
import { getVisibleRightSidebarActivityItems } from './right-sidebar-activity-visibility'
import { translate } from '@/i18n/i18n'

describe('activity bar arrangement', () => {
  it('lists the Project explorer beside Files on a bot page bound to a Project, and nowhere else', () => {
    const botDefaults = getDefaultRightSidebarActivityItems({
      t: translate,
      explorerShortcut: '',
      sourceControlShortcut: '',
      checksShortcut: '',
      portsShortcut: '',
      isBot: true,
      showsProjectExplorerTab: true
    })
    const botItems = getVisibleRightSidebarActivityItems(botDefaults, {
      isFolder: true,
      isFolderWorkspace: true,
      hasRemoteHost: false,
      isBot: true,
      isGroupHome: false,
      hasChatWorkers: false
    })
    expect(arrangeActivityItems(botItems, []).map((item) => item.id)).toEqual([
      'bot-activity',
      'bot-connectors',
      'bot-chats',
      'explorer',
      'bot-project-explorer'
    ])
    const workspaceItems = getVisibleRightSidebarActivityItems(botDefaults, {
      isFolder: true,
      isFolderWorkspace: true,
      hasRemoteHost: false,
      isBot: false,
      isGroupHome: false,
      hasChatWorkers: false
    })
    expect(workspaceItems.some((item) => item.id === 'bot-project-explorer')).toBe(false)
  })
})
