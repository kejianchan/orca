import { ChevronDown, ChevronRight, FolderX, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { boardWorkspaceStatusLabel } from '../../../../shared/session-relations/board-workspace-status'
import { BOARD_STATUSES } from './orchestration-board-model'
import { BOARD_STATUS_STYLE } from './orchestration-board-status'
import { formatBoardAgo } from './orchestration-board-format'
import type { BoardWorkspaceGroup } from './orchestration-board-workspace-groups'
import {
  BoardWorkspaceStatusBadge,
  boardWorkspaceLabel,
  boardWorkspaceTitle
} from './OrchestrationBoardWorkspaceTag'
import { BoardReviewUnhandledBadge } from './OrchestrationBoardReviewEntryRow'

const HEADING_CLASS =
  'px-3.5 pt-3.5 pb-1 text-2xs font-semibold tracking-wider text-muted-foreground uppercase'

function GroupItem({
  group,
  selected,
  now,
  onSelect
}: {
  group: BoardWorkspaceGroup
  selected: boolean
  now: number
  onSelect: (key: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { workspace } = group
  const info = workspace?.info ?? null
  const name = workspace
    ? boardWorkspaceLabel(workspace, t)
    : t('orchestrationBoard.workspace.unresolvedGroup', 'Not in a workspace')
  const total = group.entries.length
  return (
    <button
      type="button"
      onClick={() => onSelect(group.key)}
      aria-current={selected ? 'true' : undefined}
      title={workspace ? boardWorkspaceTitle(workspace, t) : undefined}
      className={cn(
        'block w-full cursor-pointer border-l-2 px-3.5 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
        selected ? 'border-l-foreground bg-accent' : 'border-l-transparent'
      )}
    >
      <span className="flex items-center gap-1.5">
        {info ? null : <FolderX className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
        <span className={cn('min-w-0 flex-1 truncate text-[13px] font-medium', !info && 'italic')}>
          {name}
        </span>
        {info ? <BoardWorkspaceStatusBadge workspaceKey={info.key} /> : null}
        {info ? <BoardReviewUnhandledBadge workspaceKey={info.key} /> : null}
        {group.attention > 0 ? (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-agent-question-text"
            title={t('orchestrationBoard.roots.attention', '{{count}} need attention', {
              count: group.attention
            })}
          >
            <TriangleAlert className="size-3" aria-hidden />
            {group.attention}
          </span>
        ) : null}
      </span>
      <span className="mt-0.5 flex gap-2 text-2xs text-muted-foreground">
        {info?.projectName ? <span className="min-w-0 truncate">{info.projectName}</span> : null}
        <span className="shrink-0">
          {t('orchestrationBoard.workspace.sessions', '{{count}} sessions', {
            count: total
          })}
        </span>
        <span className="shrink-0">{formatBoardAgo(group.lastActivityAt, now)}</span>
      </span>
      {info?.comment.trim() ? (
        <span
          className="mt-1 line-clamp-2 text-2xs whitespace-pre-wrap text-muted-foreground/90"
          title={info.comment}
        >
          {info.comment}
        </span>
      ) : null}
      <span aria-hidden className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-border">
        {BOARD_STATUSES.map((status) => {
          const count = group.counts[status] ?? 0
          return count > 0 ? (
            <span
              key={status}
              className={cn('block h-full', BOARD_STATUS_STYLE[status].bar)}
              style={{ width: `${(count / total) * 100}%` }}
            />
          ) : null
        })}
      </span>
    </button>
  )
}

function Section({
  heading,
  groups,
  selectedKey,
  now,
  onSelect,
  fold
}: {
  heading: string
  groups: readonly BoardWorkspaceGroup[]
  selectedKey: string | null
  now: number
  onSelect: (key: string) => void
  fold?: { open: boolean; onOpenChange: (open: boolean) => void }
}): React.JSX.Element | null {
  if (groups.length === 0) {
    return null
  }
  const open = fold ? fold.open : true
  return (
    <section>
      {fold ? (
        <h2>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => fold.onOpenChange(!open)}
            className={cn(
              HEADING_CLASS,
              'flex w-full cursor-pointer items-center gap-1 text-left hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
            )}
          >
            {open ? (
              <ChevronDown className="size-3" aria-hidden />
            ) : (
              <ChevronRight className="size-3" aria-hidden />
            )}
            {heading}
          </button>
        </h2>
      ) : (
        <h2 className={HEADING_CLASS}>{heading}</h2>
      )}
      {open
        ? groups.map((group) => (
            <GroupItem
              key={group.key}
              group={group}
              selected={group.key === selectedKey}
              now={now}
              onSelect={onSelect}
            />
          ))
        : null}
    </section>
  )
}

/**
 * Workspaces with dispatched work, newest first; then sessions no workspace holds; then, folded, released workspaces
 * and quiet, all-settled ones.
 */
export function OrchestrationBoardWorkspaceList({
  groups,
  selectedKey,
  now,
  historyOpen,
  onHistoryOpenChange,
  releasedOpen,
  onReleasedOpenChange,
  onSelect
}: {
  groups: readonly BoardWorkspaceGroup[]
  selectedKey: string | null
  now: number
  historyOpen: boolean
  onHistoryOpenChange: (open: boolean) => void
  releasedOpen: boolean
  onReleasedOpenChange: (open: boolean) => void
  onSelect: (key: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const history = groups.filter((group) => group.section === 'history')
  const released = groups.filter((group) => group.section === 'released')
  // The heading reuses the board's own status label table, as the badges do.
  const releasedLabel = boardWorkspaceStatusLabel(
    'released',
    i18n.resolvedLanguage ?? i18n.language
  )
  return (
    <nav
      aria-label={t('orchestrationBoard.workspace.heading', 'Workspaces')}
      className="scrollbar-sleek min-h-0 overflow-y-auto border-r border-border"
    >
      <Section
        heading={t('orchestrationBoard.workspace.heading', 'Workspaces')}
        groups={groups.filter((group) => group.section === 'active')}
        selectedKey={selectedKey}
        now={now}
        onSelect={onSelect}
      />
      <Section
        heading={t('orchestrationBoard.workspace.unresolvedSection', 'Not placed')}
        groups={groups.filter((group) => group.section === 'unresolved')}
        selectedKey={selectedKey}
        now={now}
        onSelect={onSelect}
      />
      <Section
        heading={`${releasedLabel} (${released.length})`}
        groups={released}
        selectedKey={selectedKey}
        now={now}
        onSelect={onSelect}
        fold={{ open: releasedOpen, onOpenChange: onReleasedOpenChange }}
      />
      <Section
        heading={t('orchestrationBoard.workspace.history', 'History only ({{count}})', {
          count: history.length
        })}
        groups={history}
        selectedKey={selectedKey}
        now={now}
        onSelect={onSelect}
        fold={{ open: historyOpen, onOpenChange: onHistoryOpenChange }}
      />
    </nav>
  )
}
