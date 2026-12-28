import type { Translate } from '@/i18n/use-translate'
import type { BoardNode, BoardStatus } from './orchestration-board-model'

/** Static class names per status, built only from design-system tokens so both themes stay legible. */
export const BOARD_STATUS_STYLE: Record<
  BoardStatus,
  { dot: string; text: string; bar: string; stripe: string }
> = {
  pending: {
    dot: 'bg-muted-foreground/60',
    text: 'text-muted-foreground',
    bar: 'bg-muted-foreground/60',
    stripe: 'bg-muted-foreground/60'
  },
  running: {
    dot: 'bg-agent-working',
    text: 'text-agent-working-text',
    bar: 'bg-agent-working',
    stripe: 'bg-agent-working'
  },
  waiting: {
    dot: 'bg-agent-question',
    text: 'text-agent-question-text',
    bar: 'bg-agent-question',
    stripe: 'bg-agent-question'
  },
  review: {
    dot: 'bg-status-warning',
    text: 'text-status-warning-text',
    bar: 'bg-status-warning',
    stripe: 'bg-status-warning'
  },
  reported: {
    dot: 'bg-muted-foreground/75',
    text: 'text-muted-foreground',
    bar: 'bg-muted-foreground/75',
    stripe: 'bg-muted-foreground/75'
  },
  closed: {
    dot: 'bg-foreground/25',
    text: 'text-muted-foreground',
    bar: 'bg-foreground/25',
    stripe: 'bg-foreground/25'
  },
  completed: {
    dot: 'bg-status-success',
    text: 'text-status-success',
    bar: 'bg-status-success',
    stripe: 'bg-status-success'
  },
  handed_on: {
    dot: 'bg-muted-foreground/45',
    text: 'text-muted-foreground',
    bar: 'bg-muted-foreground/45',
    stripe: 'bg-muted-foreground/45'
  },
  stopped: {
    dot: 'bg-foreground/45',
    text: 'text-foreground/70',
    bar: 'bg-foreground/45',
    stripe: 'bg-foreground/45'
  },
  failed: {
    dot: 'bg-destructive',
    text: 'text-destructive',
    bar: 'bg-destructive',
    stripe: 'bg-destructive'
  },
  archived: {
    dot: 'bg-muted-foreground/30',
    text: 'text-muted-foreground',
    bar: 'bg-muted-foreground/30',
    stripe: 'bg-muted-foreground/30'
  }
}

/** Every status the board shows, in the order the legend and the summary list them. */
export const BOARD_STATUSES: readonly BoardStatus[] = [
  'running',
  'waiting',
  'review',
  'reported',
  'handed_on',
  'pending',
  'completed',
  'closed',
  'stopped',
  'failed',
  'archived'
]

/** The statuses the toolbar can filter by; archived rows carry no state to filter on. */
export const BOARD_FILTER_STATUSES: readonly BoardStatus[] = [
  'running',
  'waiting',
  'review',
  'reported',
  'handed_on',
  'pending',
  'completed',
  'closed',
  'stopped',
  'failed'
]

export function boardStatusLabel(status: BoardStatus, t: Translate): string {
  switch (status) {
    case 'pending':
      return t('orchestrationBoard.status.pending', 'Pending')
    case 'running':
      return t('orchestrationBoard.status.running', 'In progress')
    case 'waiting':
      return t('orchestrationBoard.status.waiting', 'Waiting for reply')
    case 'review':
      return t('orchestrationBoard.status.review', 'Waiting for review')
    case 'reported':
      return t('orchestrationBoard.status.reported', 'Reported to parent')
    case 'closed':
      return t('orchestrationBoard.status.closed', 'Closed')
    case 'handed_on':
      return t('orchestrationBoard.status.handedOn', 'Handed on')
    case 'completed':
      return t('orchestrationBoard.status.completed', 'Completed')
    case 'stopped':
      return t('orchestrationBoard.status.stopped', 'Stopped')
    case 'failed':
      return t('orchestrationBoard.status.failed', 'Failed')
    case 'archived':
      return t('orchestrationBoard.status.archived', 'Archived')
  }
}

/**
 * Why a node needs the user when its status alone does not say, the most pressing first: its parent session left it
 * behind, an earlier delivery still waits, or it delivered with its helpers' decisions open.
 */
export function boardNodeNotice(
  node: Pick<BoardNode, 'orphaned' | 'openReview' | 'pendingHelperCount'>,
  t: Translate
): string | null {
  if (node.orphaned) {
    return t(
      'orchestrationBoard.notice.orphaned',
      'The parent session ended and nobody took this over; it needs you'
    )
  }
  if (node.openReview) {
    return t(
      'orchestrationBoard.notice.openReview',
      'The last delivery still waits for your review'
    )
  }
  return node.pendingHelperCount > 0
    ? t(
        'orchestrationBoard.notice.helperDecisions',
        '{{count}} decisions pending from sub-sessions',
        {
          count: node.pendingHelperCount,
          defaultValue_one: '{{count}} decision pending from sub-sessions'
        }
      )
    : null
}
