import type { Translate } from '@/i18n/use-translate'
import {
  boardManualPreviousStatus,
  boardNodeTitle,
  type BoardNode
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardNodeNotice } from './orchestration-board-status'
import {
  boardAcceptanceText,
  boardManualPreviousLabel,
  formatBoardMarkedAt
} from './orchestration-board-manual'
import { boardItemClosureText } from './orchestration-board-item-closure'

export type TimelineEntry = { key: string; tone: string; text: string; at: number | null }

/**
 * The drawer's timeline. A manual mark, closed linked items or an acceptance keep what really happened, then add why
 * the dispatch reads as it does after it.
 */
export function buildBoardTimeline(
  node: BoardNode,
  parent: BoardNode | null,
  t: Translate
): TimelineEntry[] {
  const { manual, itemClosure, acceptance, inherited } = node
  const shownStatus = acceptance
    ? acceptance.awaiting === 'review'
      ? 'review'
      : 'waiting'
    : manual
      ? boardManualPreviousStatus(manual.previous)
      : itemClosure
        ? itemClosure.previous
        : node.status
  const timeline: TimelineEntry[] = []
  if (parent && node.dispatchedAt) {
    timeline.push({
      key: 'dispatched',
      tone: 'bg-muted-foreground/60',
      text: t('orchestrationBoard.drawer.timeline.dispatched', 'Dispatched by {{parent}}', {
        parent: boardNodeTitle(parent)
      }),
      at: node.dispatchedAt
    })
  }
  if (shownStatus === 'waiting') {
    timeline.push(
      node.pendingQuestion
        ? {
            key: 'question',
            tone: BOARD_STATUS_STYLE.waiting.dot,
            text: t('orchestrationBoard.drawer.timeline.question', 'Worker asked a question'),
            at: null
          }
        : {
            key: 'awaitingReply',
            tone: BOARD_STATUS_STYLE.waiting.dot,
            text: t(
              'orchestrationBoard.drawer.timeline.awaitingReply',
              'Finished its turn and waits for your reply'
            ),
            at: node.endedAt
          }
    )
  }
  if (shownStatus === 'review') {
    timeline.push({
      key: 'review',
      tone: BOARD_STATUS_STYLE.review.dot,
      text: t('orchestrationBoard.drawer.timeline.review', 'Finished and waits for your review'),
      at: node.endedAt
    })
  }
  if (shownStatus === 'reported') {
    timeline.push({
      key: 'reported',
      tone: BOARD_STATUS_STYLE.reported.dot,
      text: t(
        'orchestrationBoard.drawer.timeline.reported',
        'Finished and reported to the parent session'
      ),
      at: node.endedAt
    })
  }
  if (shownStatus === 'handed_on') {
    timeline.push({
      key: 'handedOn',
      tone: BOARD_STATUS_STYLE.handed_on.dot,
      text: t(
        'orchestrationBoard.drawer.timeline.handedOn',
        'Finished; a follow-up took this work over'
      ),
      at: node.endedAt
    })
  }
  if (shownStatus === 'completed') {
    timeline.push({
      key: 'done',
      tone: BOARD_STATUS_STYLE.completed.dot,
      text: t('orchestrationBoard.drawer.timeline.completed', 'Finished'),
      at: node.endedAt
    })
  }
  if (shownStatus === 'stopped') {
    timeline.push({
      key: 'stopped',
      tone: BOARD_STATUS_STYLE.stopped.dot,
      text: t('orchestrationBoard.drawer.timeline.stopped', 'Stopped by the main session'),
      at: node.endedAt
    })
  }
  if (shownStatus === 'failed') {
    timeline.push({
      key: 'failed',
      tone: BOARD_STATUS_STYLE.failed.dot,
      text: t('orchestrationBoard.drawer.timeline.failed', 'Failed'),
      at: node.endedAt
    })
  }
  if (manual) {
    timeline.push({
      key: 'manual',
      tone: BOARD_STATUS_STYLE.completed.dot,
      text: t(
        'orchestrationBoard.drawer.timeline.manual',
        'Marked as completed by hand on {{time}} (was: {{previous}})',
        {
          time: formatBoardMarkedAt(manual.markedAt),
          previous: boardManualPreviousLabel(manual, t)
        }
      ),
      at: manual.markedAt
    })
  }
  if (itemClosure) {
    timeline.push({
      key: 'itemClosure',
      tone: BOARD_STATUS_STYLE.closed.dot,
      text: boardItemClosureText(itemClosure, t),
      at: null
    })
  }
  if (acceptance) {
    timeline.push({
      key: 'acceptance',
      tone: BOARD_STATUS_STYLE.completed.dot,
      text: boardAcceptanceText(acceptance, t),
      at: acceptance.at
    })
  }
  if (inherited) {
    timeline.push({
      key: 'inheritedAcceptance',
      tone: BOARD_STATUS_STYLE.completed.dot,
      text: t(
        'orchestrationBoard.drawer.timeline.inherited',
        'Completed with the acceptance of the parent session {{parent}}',
        { parent: parent ? boardNodeTitle(parent) : inherited.parentSessionId }
      ),
      at: inherited.acceptance.at
    })
  }
  const notice = boardNodeNotice(node, t)
  if (notice) {
    const key = node.orphaned ? 'orphaned' : 'notice'
    timeline.push({ key, tone: BOARD_STATUS_STYLE.review.dot, text: notice, at: null })
  }
  return timeline
}
