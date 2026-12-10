import type { Translate } from '@/i18n/use-translate'
import type { SessionRelationWorkerActivity } from '../../../../shared/session-relations/session-relation-board-facts'
import type { BoardNode } from './orchestration-board-model'

/** Quiet this long, a worker that should be busy gets the warning tone; the hint never changes its status. */
export const BOARD_WORKER_QUIET_WARN_MS = 10 * 60_000

/** A line under a node's status about its worker's own agent: what it is doing and how long it has been quiet. */
export type BoardWorkerHint = { text: string; warn: boolean }

/** "3 minutes" / "2 hours" / "1 day", floored so it never overstates the gap. */
export function formatBoardQuiet(ms: number, t: Translate): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 60) {
    return t('orchestrationBoard.worker.minutes', '{{count}} min', { count: minutes })
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return t('orchestrationBoard.worker.hours', '{{count}} h', { count: hours })
  }
  return t('orchestrationBoard.worker.days', '{{count}} d', { count: Math.floor(hours / 24) })
}

function activityLabel(activity: SessionRelationWorkerActivity['activity'], t: Translate): string {
  switch (activity) {
    case 'working':
      return t('orchestrationBoard.worker.working', 'Working')
    case 'blocked':
      return t('orchestrationBoard.worker.blocked', 'Blocked')
    case 'waiting':
      return t('orchestrationBoard.worker.waiting', 'Waiting for input')
    case 'done':
      return t('orchestrationBoard.worker.idle', 'Idle')
    case 'unknown':
      return t('orchestrationBoard.worker.unknown', 'Status unknown')
  }
}

/**
 * The worker hint for a node whose dispatch may still have a live worker. `warn` marks what a person may want to look
 * at: a worker gone quiet past the limit while its dispatch is in progress, or a terminal that exited without a report.
 */
export function boardWorkerHint(
  node: BoardNode,
  now: number,
  t: Translate
): BoardWorkerHint | null {
  const worker = node.latest?.worker
  const status = node.status
  if (!worker || node.manual || !status) {
    return null
  }
  if (status !== 'pending' && status !== 'running' && status !== 'waiting' && status !== 'review') {
    return null
  }
  const inProgress = status === 'running' || status === 'pending'
  if (worker.liveness === 'exited') {
    return {
      text: t('orchestrationBoard.worker.exited', 'Terminal exited'),
      warn: inProgress
    }
  }
  const label = activityLabel(worker.activity, t)
  if (worker.lastActivityAt === null) {
    return { text: label, warn: false }
  }
  const quietMs = Math.max(0, now - worker.lastActivityAt)
  const quiet = formatBoardQuiet(quietMs, t)
  const longQuiet = quietMs >= BOARD_WORKER_QUIET_WARN_MS
  switch (worker.activity) {
    case 'done':
      return {
        text: t('orchestrationBoard.worker.idleFor', 'Idle {{duration}}', { duration: quiet }),
        // Its turn ended but it has not reported: the dispatch is still open.
        warn: inProgress && longQuiet
      }
    case 'unknown':
      return {
        text: t('orchestrationBoard.worker.noUpdate', '{{label}} · no update in {{duration}}', {
          label,
          duration: quiet
        }),
        warn: false
      }
    case 'working':
    case 'blocked':
    case 'waiting':
      return quietMs < 60_000
        ? {
            text: t('orchestrationBoard.worker.activeNow', '{{label}} · active just now', {
              label
            }),
            warn: false
          }
        : {
            text: t('orchestrationBoard.worker.quiet', '{{label}} · no activity for {{duration}}', {
              label,
              duration: quiet
            }),
            warn: inProgress && longQuiet
          }
  }
}
