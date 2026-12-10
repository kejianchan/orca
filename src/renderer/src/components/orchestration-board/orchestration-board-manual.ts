import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  boardManualPreviousStatus,
  type BoardManualBlock,
  type BoardManualMark
} from './orchestration-board-model'
import { boardStatusLabel } from './orchestration-board-status'

/** What the board offers for one dispatch: undo a mark, mark it, a disabled mark with its reason, or nothing. */
export type BoardManualOffer =
  | { kind: 'unmark' }
  | { kind: 'mark' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'none' }

export function boardManualOffer(
  manual: BoardManualMark | null,
  block: BoardManualBlock,
  t: Translate
): BoardManualOffer {
  if (manual) {
    return { kind: 'unmark' }
  }
  switch (block) {
    case null:
      return { kind: 'mark' }
    case 'pending':
      return {
        kind: 'blocked',
        reason: t(
          'orchestrationBoard.manual.blocked.pending',
          'Not dispatched yet. Wait for the dispatch to end, or have the main session stop the worker, before marking it.'
        )
      }
    case 'running':
      return {
        kind: 'blocked',
        reason: t(
          'orchestrationBoard.manual.blocked.running',
          'Still in progress. Wait for the worker to finish, or have the main session stop it, before marking it.'
        )
      }
    case 'question':
      return {
        kind: 'blocked',
        reason: t(
          'orchestrationBoard.manual.blocked.question',
          'The worker has an unanswered question. Answer it, or have the main session stop the worker, before marking it.'
        )
      }
    case 'completed':
    case 'unknown':
      return { kind: 'none' }
  }
}

export function formatBoardMarkedAt(markedAt: number): string {
  return uiDateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(markedAt)
}

/** "Failed · <reason>": the state a manual mark replaced, with its failure reason when there was one. */
export function boardManualPreviousLabel(manual: BoardManualMark, t: Translate): string {
  const status = boardManualPreviousStatus(manual.previous)
  const label = boardStatusLabel(status, t)
  // A stop's reason only repeats the status.
  return manual.previous.failureReason && status !== 'stopped'
    ? `${label} · ${manual.previous.failureReason}`
    : label
}
