import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  isPluginSender,
  PLUGIN_SENDER_PREFIX
} from '../../../../shared/orchestration/mailbox/plugin-sender'
import type { SessionRelationAwaiting } from '../../../../shared/session-relations/session-relation-types'
import {
  boardManualPreviousStatus,
  type BoardManualBlock,
  type BoardManualMark
} from './orchestration-board-model'
import type { BoardAcceptance } from './orchestration-board-derive'
import { boardStatusLabel } from './orchestration-board-status'

/**
 * What the board offers for one dispatch: undo an acceptance, undo a mark, accept (a dispatch waiting on review or a
 * reply), mark (a failed or stopped one), a disabled mark with its reason, or nothing.
 */
export type BoardManualOffer =
  | { kind: 'unaccept'; acceptance: BoardAcceptance }
  | { kind: 'unmark' }
  | { kind: 'accept'; awaiting: SessionRelationAwaiting }
  | { kind: 'mark' }
  | { kind: 'blocked'; reason: string }
  | { kind: 'none' }

/** The facts the offer reads, which a board node and each dispatch in its history both carry. */
export type BoardOfferFacts = {
  manual: BoardManualMark | null
  manualBlock: BoardManualBlock
  acceptance: BoardAcceptance | null
  acceptable: SessionRelationAwaiting | null
}

export function boardManualOffer(facts: BoardOfferFacts, t: Translate): BoardManualOffer {
  if (facts.acceptance) {
    return { kind: 'unaccept', acceptance: facts.acceptance }
  }
  if (facts.manual) {
    return { kind: 'unmark' }
  }
  if (facts.acceptable) {
    return { kind: 'accept', awaiting: facts.acceptable }
  }
  switch (facts.manualBlock) {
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
    case 'awaiting':
    case 'unknown':
      return { kind: 'none' }
  }
}

/** The button label for an offer that has one. */
export function boardOfferLabel(
  offer: Exclude<BoardManualOffer, { kind: 'none' }>,
  t: Translate
): string {
  switch (offer.kind) {
    case 'unaccept':
      return offer.acceptance.kind === 'accepted'
        ? t('orchestrationBoard.accept.undo', 'Undo acceptance')
        : t('orchestrationBoard.accept.undoAnswered', 'Undo answered')
    case 'unmark':
      return t('orchestrationBoard.manual.unmark', 'Undo manual mark')
    case 'accept':
      return offer.awaiting === 'review'
        ? t('orchestrationBoard.accept.accept', 'Accept')
        : t('orchestrationBoard.accept.answered', 'Mark as answered')
    case 'mark':
    case 'blocked':
      return t('orchestrationBoard.manual.mark', 'Mark as completed')
  }
}

/** The tag beside an accepted dispatch's status: "Accepted · <time>" or "Answered · <time>". */
export function boardAcceptanceTagLabel(acceptance: BoardAcceptance, t: Translate): string {
  const time = formatBoardMarkedAt(acceptance.at)
  return acceptance.kind === 'accepted'
    ? t('orchestrationBoard.accept.tag', 'Accepted · {{time}}', { time })
    : t('orchestrationBoard.accept.tagAnswered', 'Answered · {{time}}', { time })
}

/** A plugin reads by the last segment of its key, never its raw address. */
function boardAcceptanceRecorder(by: string, t: Translate): string {
  if (by === 'board') {
    return t('orchestrationBoard.accept.byBoard', 'this board')
  }
  return isPluginSender(by)
    ? t('orchestrationBoard.accept.byPlugin', 'plugin {{name}}', {
        name: by.slice(PLUGIN_SENDER_PREFIX.length).split('.').at(-1)
      })
    : by
}

/** Who recorded the acceptance and what the dispatch showed before: for the tag's tooltip and the timeline. */
export function boardAcceptanceText(acceptance: BoardAcceptance, t: Translate): string {
  const previous = boardStatusLabel(acceptance.awaiting === 'review' ? 'review' : 'waiting', t)
  const by = boardAcceptanceRecorder(acceptance.by, t)
  const base =
    acceptance.kind === 'accepted'
      ? t(
          'orchestrationBoard.accept.acceptedText',
          'Accepted by {{by}} on {{time}} (was: {{previous}})',
          { by, time: formatBoardMarkedAt(acceptance.at), previous }
        )
      : t(
          'orchestrationBoard.accept.answeredText',
          'Answered by {{by}} on {{time}} (was: {{previous}})',
          { by, time: formatBoardMarkedAt(acceptance.at), previous }
        )
  return acceptance.note ? `${base} · ${acceptance.note}` : base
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
