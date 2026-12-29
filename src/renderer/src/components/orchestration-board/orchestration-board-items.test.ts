import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'

const calls: string[] = []
const store = {
  closeOrchestrationBoardPage: vi.fn(() => calls.push('close')),
  setActiveView: vi.fn((view: string) => calls.push(`view:${view}`))
}

vi.mock('@/store/index', () => ({ useAppStore: { getState: () => store } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('@/components/bots/sidebar/rows/BotRow', () => ({
  openBotHomePanelFromSidebar: vi.fn((bot: Bot, onOpened: () => void) => {
    calls.push(`home:${bot.id}`)
    onOpened()
  })
}))
vi.mock('@/components/bots/items/opening/bot-item-open', () => ({
  openBotItem: vi.fn((bot: Bot, uid: string) => calls.push(`item:${bot.id}:${uid}`))
}))

const { toast } = await import('sonner')
const { boardItemBot, openBoardItem } = await import('./orchestration-board-items')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the item open reads only id and host.
const bot = (id: string, hostId = 'local') => ({ id, hostId }) as unknown as Bot

const item: SessionRelationItemRef = {
  uid: 'u1',
  number: 12,
  title: 'Board tweaks',
  status: 'working',
  ownerBotId: 'b1'
}

afterEach(() => {
  calls.length = 0
  vi.clearAllMocks()
})

describe('openBoardItem', () => {
  it('finds the owning bot on this computer only', () => {
    expect(boardItemBot(item, [bot('b1', 'ssh:other'), bot('b1')])).toMatchObject({
      hostId: 'local'
    })
    expect(boardItemBot(item, [bot('b2')])).toBeNull()
  })

  it('leaves the board, then opens the item in its bot’s Items panel', () => {
    openBoardItem(item, [bot('b1')])
    expect(calls).toEqual(['close', 'view:terminal', 'home:b1', 'item:b1:u1'])
  })

  it('stays on the board and says so when the bot is not here', () => {
    openBoardItem(item, [])
    expect(calls).toEqual([])
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
