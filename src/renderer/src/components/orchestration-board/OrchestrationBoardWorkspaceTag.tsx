import { ChevronDown, Folder, FolderX } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { i18n } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { useTranslate } from '@/i18n/use-translate'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  BOARD_WORKSPACE_STATUS_IDS,
  DEFAULT_BOARD_WORKSPACE_STATUS,
  boardWorkspaceStatusHint,
  boardWorkspaceStatusLabel,
  type BoardWorkspaceStatusId
} from '../../../../shared/session-relations/board-workspace-status'
import { useBoardWorkspaceStatus } from './orchestration-board-workspace-status'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'

/** The name a workspace tag shows; a workspace no longer listed, or a directory outside every workspace, says so. */
export function boardWorkspaceLabel(workspace: BoardNodeWorkspace, t: Translate): string {
  if (workspace.info) {
    return workspace.info.name
  }
  if (workspace.key) {
    return workspace.label
      ? t('orchestrationBoard.workspace.removedNamed', '{{name}} (removed)', {
          name: workspace.label
        })
      : t('orchestrationBoard.workspace.removed', 'Removed workspace')
  }
  return workspace.label ?? t('orchestrationBoard.workspace.unresolved', 'Not in a workspace')
}

/** Hover text: project, name and path, or why the session has no workspace. */
export function boardWorkspaceTitle(workspace: BoardNodeWorkspace, t: Translate): string {
  const parts = [workspace.info?.projectName, boardWorkspaceLabel(workspace, t), workspace.path]
  if (!workspace.key) {
    parts.push(
      t('orchestrationBoard.workspace.unresolvedHint', 'This directory is in no Orca workspace')
    )
  }
  return [...new Set(parts.filter((part): part is string => Boolean(part)))].join('\n')
}

/** Folder icon and workspace name, as cards show where a session runs. */
export function BoardWorkspaceTag({
  workspace,
  className
}: {
  workspace: BoardNodeWorkspace
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const Icon = workspace.info ? Folder : FolderX
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1.5', className)}
      title={boardWorkspaceTitle(workspace, t)}
    >
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className={cn('min-w-0 truncate', !workspace.info && 'italic')}>
        {workspace.info?.projectName ? (
          <span className="text-muted-foreground/70">{workspace.info.projectName} / </span>
        ) : null}
        {boardWorkspaceLabel(workspace, t)}
      </span>
    </span>
  )
}

const STATUS_TONE: Record<BoardWorkspaceStatusId, { tone: string; dot: string }> = {
  'in-progress': { tone: 'text-sky-600 dark:text-sky-300', dot: 'bg-sky-500' },
  'awaiting-acceptance': { tone: 'text-amber-700 dark:text-amber-200', dot: 'bg-amber-500' },
  'pending-release': { tone: 'text-violet-600 dark:text-violet-300', dot: 'bg-violet-500' },
  released: { tone: 'text-emerald-700 dark:text-emerald-200', dot: 'bg-emerald-500' }
}

function StatusDot({ status }: { status: BoardWorkspaceStatusId }): React.JSX.Element {
  return (
    <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', STATUS_TONE[status].dot)} />
  )
}

/**
 * The Orchestration Board's own status for a workspace (never Orca's workspace status). Clicking it lists the four
 * statuses; picking one saves it. Inside a clickable row the click stays on the badge.
 */
export function BoardWorkspaceStatusBadge({
  workspaceKey,
  className
}: {
  workspaceKey: string
  className?: string
}): React.JSX.Element {
  // Subscribes to UI language changes; the labels come from the board's own table.
  useTranslate()
  const language = i18n.resolvedLanguage ?? i18n.language
  const api = useBoardWorkspaceStatus()
  const status = api?.statusOf(workspaceKey) ?? DEFAULT_BOARD_WORKSPACE_STATUS
  const label = boardWorkspaceStatusLabel(status, language)
  const badgeClass = cn(
    'inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-px text-3xs',
    STATUS_TONE[status].tone,
    className
  )
  if (!api) {
    return (
      <span className={badgeClass}>
        <StatusDot status={status} />
        {label}
      </span>
    )
  }
  const stop = (event: React.SyntheticEvent): void => event.stopPropagation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-haspopup="menu"
          title={boardWorkspaceStatusHint(label, language)}
          className={cn(
            badgeClass,
            'cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
          )}
          onClick={stop}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.stopPropagation()
            }
          }}
        >
          <StatusDot status={status} />
          {label}
          <ChevronDown className="size-2.5 shrink-0 opacity-70" aria-hidden />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-40" onClick={stop}>
        <DropdownMenuRadioGroup value={status}>
          {BOARD_WORKSPACE_STATUS_IDS.map((option) => (
            <DropdownMenuRadioItem
              key={option}
              value={option}
              onSelect={() => {
                if (option !== status) {
                  api.setStatus(workspaceKey, option)
                }
              }}
            >
              <StatusDot status={option} />
              <span className={STATUS_TONE[option].tone}>
                {boardWorkspaceStatusLabel(option, language)}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
