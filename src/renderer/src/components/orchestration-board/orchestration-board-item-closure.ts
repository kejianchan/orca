import type { Translate } from '@/i18n/use-translate'
import type { BoardItemClosure } from './orchestration-board-model'
import { boardStatusLabel } from './orchestration-board-status'

/** The small tag beside a status closed items set: "Item done", "Item canceled", or "Items closed" for a mix. */
export function boardItemClosureTagLabel(closure: BoardItemClosure, t: Translate): string {
  switch (closure.outcome) {
    case 'done':
      return t('orchestrationBoard.itemClosure.tag.done', 'Item done')
    case 'canceled':
      return t('orchestrationBoard.itemClosure.tag.canceled', 'Item canceled')
    case 'closed':
      return t('orchestrationBoard.itemClosure.tag.closed', 'Items closed')
  }
}

/** Why the dispatch reads closed, with the state it had: for the tag's tooltip and the drawer's timeline. */
export function boardItemClosureText(closure: BoardItemClosure, t: Translate): string {
  const previous = boardStatusLabel(closure.previous, t)
  switch (closure.outcome) {
    case 'done':
      return t(
        'orchestrationBoard.itemClosure.done',
        'The linked item is done; there is no acceptance record (was: {{previous}})',
        { previous }
      )
    case 'canceled':
      return t(
        'orchestrationBoard.itemClosure.canceled',
        'The linked item was canceled; there is no acceptance record (was: {{previous}})',
        { previous }
      )
    case 'closed':
      return t(
        'orchestrationBoard.itemClosure.closed',
        'Every linked item is closed; there is no acceptance record (was: {{previous}})',
        { previous }
      )
  }
}
