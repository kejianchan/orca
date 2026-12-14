import { Folder, FolderX } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { Translate } from '@/i18n/use-translate'
import { useTranslate } from '@/i18n/use-translate'
import { DEFAULT_WORKSPACE_STATUS_ID } from '../../../../shared/workspace/status/workspace-statuses'
import { useWorkspaceBoardStatuses } from '../sidebar/workspace-status/presentation/use-workspace-board-statuses'
import { getWorkspaceStatusVisualMeta } from '../sidebar/workspace-status/presentation/workspace-status'
import { translateWorkspaceBoardStatusLabel } from '../sidebar/workspace-status/presentation/workspace-board-status-label'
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

/** The workspace's board status as the sidebar's workspace board shows it; read-only here. */
export function BoardWorkspaceStatusBadge({
  statusId,
  className
}: {
  statusId: string | null
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const statuses = useWorkspaceBoardStatuses()
  const id = statusId ?? DEFAULT_WORKSPACE_STATUS_ID
  const status = statuses.find((candidate) => candidate.id === id)
  if (!status) {
    return null
  }
  const meta = getWorkspaceStatusVisualMeta(status, t)
  const label = translateWorkspaceBoardStatusLabel(status, t)
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-px text-3xs',
        meta.tone,
        className
      )}
      title={t('orchestrationBoard.workspace.statusHint', 'Workspace status: {{status}}', {
        status: label
      })}
    >
      <meta.icon className="size-3 shrink-0" />
      {label}
    </span>
  )
}
