import type { Translate } from '@/i18n/use-translate'
import type { SessionHookBlock } from '../../../../shared/session-relations/session-hook-block'
import { formatBoardMarkedAt } from './orchestration-board-manual'

export function hookBlockKindLabel(block: SessionHookBlock, t: Translate): string {
  switch (block.inputKind) {
    case 'task':
      return t('orchestrationBoard.hookBlock.kind.task', 'Dispatched task brief')
    case 'mail':
      return t('orchestrationBoard.hookBlock.kind.mail', 'Orchestration message')
    case 'task-notification':
      return t(
        'orchestrationBoard.hookBlock.kind.taskNotification',
        'Background task or subagent completion notice'
      )
    case 'board-dispatch':
      return t('orchestrationBoard.hookBlock.kind.boardDispatch', 'Board dispatch')
    case 'unknown':
      return t('orchestrationBoard.hookBlock.kind.unknown', 'Could not tell')
  }
}

export function hookBlockNotifiedText(block: SessionHookBlock, t: Translate): string {
  const base = hookBlockNotifiedBase(block, t)
  // The main process reminded the blocked session itself; say so.
  return block.reminded
    ? `${base} · ${t('orchestrationBoard.hookBlock.reminded', 'Reminder sent to the session')}`
    : base
}

function hookBlockNotifiedBase(block: SessionHookBlock, t: Translate): string {
  if (block.notified) {
    return t('orchestrationBoard.hookBlock.notified', 'Notified {{to}}', { to: block.notified.to })
  }
  if (block.suppressed === 'board-banner') {
    return t(
      'orchestrationBoard.hookBlock.boardBanner',
      'The board has told you; send it again from the banner'
    )
  }
  return block.suppressed === 'notice-blocked'
    ? t(
        'orchestrationBoard.hookBlock.noticeBlocked',
        'The notice itself was blocked; nobody was notified again'
      )
    : t('orchestrationBoard.hookBlock.noDispatcher', 'There was no dispatcher to notify')
}

export function hookBlockTagText(block: SessionHookBlock, t: Translate): string {
  const label = t('orchestrationBoard.hookBlock.tag', 'Input blocked')
  return block.count > 1 ? `${label} ×${block.count}` : label
}

export function hookBlockTooltip(block: SessionHookBlock, t: Translate): string {
  return [
    hookBlockKindLabel(block, t),
    block.reason,
    hookBlockNotifiedText(block, t),
    formatBoardMarkedAt(block.latestAt)
  ].join(' · ')
}
