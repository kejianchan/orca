import { Folder, FolderX } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { Translate } from '@/i18n/use-translate'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'

/** The name a workspace tag shows; a workspace no longer listed, or a directory outside every workspace, says so. */
function boardWorkspaceLabel(workspace: BoardNodeWorkspace, t: Translate): string {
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
function boardWorkspaceTitle(workspace: BoardNodeWorkspace, t: Translate): string {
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
