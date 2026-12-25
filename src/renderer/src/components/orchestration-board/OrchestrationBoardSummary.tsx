import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardRoot } from './orchestration-board-model'
import { BOARD_STATUS_STYLE } from './orchestration-board-status'
import { formatBoardTokens } from './orchestration-board-format'

/** The counts over the graph; the older-records note shares their row so neither covers the other. */
export function OrchestrationBoardSummary({
  root,
  totalTokens
}: {
  root: BoardRoot
  totalTokens: number
}): React.JSX.Element {
  const t = useTranslate()
  const counts = root.counts
  const stats = [
    {
      key: 'children',
      value: root.descendantCount,
      label: t('orchestrationBoard.summary.children', 'Sub-sessions'),
      tone: ''
    },
    {
      key: 'active',
      value: counts.running + counts.pending,
      label: t('orchestrationBoard.summary.active', 'In progress'),
      tone: BOARD_STATUS_STYLE.running.text
    },
    {
      key: 'waiting',
      value: counts.waiting,
      label: t('orchestrationBoard.summary.waiting', 'Waiting'),
      tone: BOARD_STATUS_STYLE.waiting.text
    },
    {
      key: 'review',
      value: counts.review,
      label: t('orchestrationBoard.summary.review', 'Review'),
      tone: BOARD_STATUS_STYLE.review.text
    },
    {
      key: 'reported',
      value: counts.reported,
      label: t('orchestrationBoard.summary.reported', 'Reported'),
      tone: BOARD_STATUS_STYLE.reported.text
    },
    {
      key: 'handedOn',
      value: counts.handed_on,
      label: t('orchestrationBoard.summary.handedOn', 'Handed on'),
      tone: BOARD_STATUS_STYLE.handed_on.text
    },
    {
      key: 'closed',
      value: counts.closed,
      label: t('orchestrationBoard.summary.closed', 'Closed'),
      tone: BOARD_STATUS_STYLE.closed.text
    },
    {
      key: 'stopped',
      value: counts.stopped,
      label: t('orchestrationBoard.summary.stopped', 'Stopped'),
      tone: BOARD_STATUS_STYLE.stopped.text
    },
    {
      key: 'failed',
      value: counts.failed,
      label: t('orchestrationBoard.summary.failed', 'Failed'),
      tone: BOARD_STATUS_STYLE.failed.text
    },
    {
      key: 'tokens',
      value: formatBoardTokens(totalTokens),
      label: t('orchestrationBoard.summary.tokens', 'Total tokens'),
      tone: ''
    }
  ]

  return (
    <div
      data-board-summary=""
      className="pointer-events-none absolute inset-x-3 top-3 flex items-start gap-2"
    >
      <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
        {stats.map((stat) => (
          <div
            key={stat.key}
            className="min-w-[4.75rem] rounded-lg border border-border bg-card px-2.5 py-1.5"
          >
            <div className={cn('text-base font-semibold tabular-nums', stat.tone)}>
              {stat.value}
            </div>
            <div className="text-2xs text-muted-foreground">{stat.label}</div>
          </div>
        ))}
      </div>

      {root.group === 'older' ? (
        <div
          role="note"
          data-board-interactive=""
          className="pointer-events-auto max-w-xs shrink rounded-lg border border-status-warning-border bg-status-warning-background px-2.5 py-1.5 text-2xs text-status-warning-text"
        >
          {t(
            'orchestrationBoard.notice.older',
            'Live dispatch data for this orchestration has been cleaned up. Showing the permanent relation records and session history only.'
          )}
        </div>
      ) : null}
    </div>
  )
}
