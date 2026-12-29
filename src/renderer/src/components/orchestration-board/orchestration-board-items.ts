import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { openBotHomePanelFromSidebar } from '@/components/bots/sidebar/rows/BotRow'
import { openBotItem } from '@/components/bots/items/opening/bot-item-open'
import type { Bot } from '../../../../shared/bot-types'
import type { BotItemStatus } from '../../../../shared/bots/items/bot-items'
import type { SessionRelationItemRef } from '../../../../shared/session-relations/session-relation-board-facts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { BoardNode } from './orchestration-board-model'

/** The items the node's latest dispatch works for, first the one it was started for. */
export function boardNodeItems(node: BoardNode): readonly SessionRelationItemRef[] {
  return node.latest?.items ?? []
}

export function boardItemStatusLabel(status: BotItemStatus, t: Translate): string {
  switch (status) {
    case 'planned':
      return t('orchestrationBoard.item.status.planned', 'Planned')
    case 'working':
      return t('orchestrationBoard.item.status.working', 'In progress')
    case 'waiting':
      return t('orchestrationBoard.item.status.waiting', 'Waiting')
    case 'needs_you':
      return t('orchestrationBoard.item.status.needsYou', 'Needs you')
    case 'done':
      return t('orchestrationBoard.item.status.done', 'Done')
    case 'canceled':
      return t('orchestrationBoard.item.status.canceled', 'Canceled')
  }
}

/** The bot on this computer whose Items list holds the item; the board lists this computer's sessions only. */
export function boardItemBot(
  item: Pick<SessionRelationItemRef, 'ownerBotId'>,
  bots: readonly Bot[]
): Bot | null {
  return (
    bots.find((bot) => bot.id === item.ownerBotId && bot.hostId === LOCAL_EXECUTION_HOST_ID) ?? null
  )
}

/** Leaves the board for the item's bot and opens the item in its Items panel on the right. */
export function openBoardItem(item: SessionRelationItemRef, bots: readonly Bot[]): void {
  const bot = boardItemBot(item, bots)
  if (!bot) {
    toast.error(
      translate(
        'orchestrationBoard.item.botMissing',
        'The bot that owns item #{{number}} is not on this computer.',
        { number: item.number }
      )
    )
    return
  }
  const state = useAppStore.getState()
  state.closeOrchestrationBoardPage()
  state.setActiveView('terminal')
  openBotHomePanelFromSidebar(bot, () => openBotItem(bot, item.uid, item.ownerBotId))
}
