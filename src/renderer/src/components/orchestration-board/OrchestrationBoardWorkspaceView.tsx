import { useState } from 'react'
import { ChevronDown, ChevronRight, CornerUpLeft, FolderX, GitBranch } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { boardAgentLabel, boardNodeTitle } from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardNodeNotice, boardStatusLabel } from './orchestration-board-status'
import { formatBoardAgo } from './orchestration-board-format'
import { boardWorkerHint } from './orchestration-board-worker-hint'
import {
  boardEntryOrigin,
  splitBoardWorkspaceEntries,
  type BoardWorkspaceEntry,
  type BoardWorkspaceGroup
} from './orchestration-board-workspace-groups'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import { BoardAcceptanceTag } from './OrchestrationBoardAcceptanceTag'
import { BoardManualTag } from './OrchestrationBoardManualTag'
import { BoardItemClosureTag } from './OrchestrationBoardItemClosureTag'
import { BoardNodeItemChip, BoardNodeWorkerHint } from './OrchestrationBoardNodeFacts'
import {
  BoardWorkspaceStatusBadge,
  BoardWorkspaceTag,
  boardWorkspaceLabel
} from './OrchestrationBoardWorkspaceTag'
import { OrchestrationBoardReviewChecklist } from './OrchestrationBoardReviewChecklist'

function EntryCard({
  entry,
  bots,
  now,
  selected,
  workspace,
  onSelect,
  onOpenInDispatch
}: {
  entry: BoardWorkspaceEntry
  bots: readonly Bot[]
  now: number
  selected: boolean
  /** Shown for workers no workspace holds, whose directory is the only place known. */
  workspace: BoardNodeWorkspace | null
  onSelect: (id: string) => void
  onOpenInDispatch: (rootId: string, nodeId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { node } = entry
  const title = boardNodeTitle(node)
  const styles = node.status ? BOARD_STATUS_STYLE[node.status] : null
  const workerHint = boardWorkerHint(node, now, t)
  const origin = boardEntryOrigin(entry, bots)
  const notice = boardNodeNotice(node, t)
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-lg border bg-card text-card-foreground transition-[border-color,box-shadow]',
        selected
          ? 'border-ring ring-2 ring-ring/30'
          : 'border-border hover:border-muted-foreground/50'
      )}
    >
      {styles ? (
        <span
          aria-hidden
          className={cn('absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r', styles.stripe)}
        />
      ) : null}
      <button
        type="button"
        onClick={() => onSelect(node.id)}
        aria-pressed={selected}
        aria-label={title}
        className="block w-full cursor-pointer px-3 pt-2.5 pb-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="flex w-full items-center gap-1.5">
          <span className="shrink-0 rounded bg-muted px-1.5 py-px text-3xs font-semibold text-muted-foreground uppercase">
            {boardAgentLabel(node.agent)}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={title}>
            {title}
          </span>
          <BoardNodeItemChip node={node} />
        </span>
        <span className="mt-1.5 flex w-full items-center gap-1.5 text-2xs text-muted-foreground">
          {node.status && styles ? (
            <span className={cn('inline-flex items-center gap-1 whitespace-nowrap', styles.text)}>
              <span aria-hidden className={cn('size-1.5 rounded-full', styles.dot)} />
              {boardStatusLabel(node.status, t)}
              {node.acceptance ? <BoardAcceptanceTag acceptance={node.acceptance} /> : null}
              {node.manual ? <BoardManualTag manual={node.manual} /> : null}
              {node.itemClosure ? <BoardItemClosureTag closure={node.itemClosure} /> : null}
            </span>
          ) : null}
          {workerHint ? <BoardNodeWorkerHint hint={workerHint} /> : null}
          {node.session?.branch ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <GitBranch className="size-3 shrink-0" aria-hidden />
              <span className="min-w-0 truncate font-mono">{node.session.branch}</span>
            </span>
          ) : null}
          <span className="ml-auto shrink-0">{formatBoardAgo(entry.lastActivityAt, now)}</span>
        </span>
        {notice && styles ? (
          <span className={cn('mt-1 block text-2xs', styles.text)}>{notice}</span>
        ) : null}
        {workspace ? (
          <span className="mt-1 flex w-full items-center text-2xs text-muted-foreground">
            <BoardWorkspaceTag workspace={workspace} />
          </span>
        ) : null}
      </button>
      <button
        type="button"
        onClick={() => onOpenInDispatch(entry.root.node.id, node.id)}
        title={t('orchestrationBoard.workspace.originHint', 'Show in its dispatch tree')}
        className="mx-3 mb-2 inline-flex max-w-[calc(100%-1.5rem)] cursor-pointer items-center gap-1 rounded text-2xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <CornerUpLeft className="size-3 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          {t('orchestrationBoard.workspace.origin', 'From {{name}}', {
            name: origin
          })}
        </span>
      </button>
    </div>
  )
}

/** One workspace's dispatched sessions, with its board status and comment shown read-only above them. */
export function OrchestrationBoardWorkspaceView({
  group,
  workspaces,
  bots,
  now,
  selectedId,
  fold,
  onSelect,
  onOpenInDispatch
}: {
  group: BoardWorkspaceGroup
  workspaces: ReadonlyMap<string, BoardNodeWorkspace>
  bots: readonly Bot[]
  now: number
  selectedId: string | null
  /** Whether "Hide ended" folds settled sessions here. */
  fold: boolean
  onSelect: (id: string) => void
  onOpenInDispatch: (rootId: string, nodeId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  // Which groups the person unfolded; switching groups keeps each one's choice for this visit.
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(() => new Set())
  const { workspace } = group
  const info = workspace?.info ?? null
  const name = workspace
    ? boardWorkspaceLabel(workspace, t)
    : t('orchestrationBoard.workspace.unresolvedGroup', 'Not in a workspace')
  const { shown, folded } = splitBoardWorkspaceEntries(group.entries, {
    fold,
    keepVisible: selectedId
  })
  const foldOpen = openFolds.has(group.key)
  const unresolved = workspace === null
  const renderEntry = (entry: BoardWorkspaceEntry): React.JSX.Element => (
    <EntryCard
      key={entry.node.id}
      entry={entry}
      bots={bots}
      now={now}
      selected={entry.node.id === selectedId}
      workspace={unresolved ? (workspaces.get(entry.node.id) ?? null) : null}
      onSelect={onSelect}
      onOpenInDispatch={onOpenInDispatch}
    />
  )
  return (
    <div className="scrollbar-sleek min-h-0 min-w-0 flex-1 overflow-y-auto">
      <header className="border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          {info ? null : <FolderX className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          <h2 className={cn('min-w-0 truncate text-sm font-semibold', !info && 'italic')}>
            {info?.projectName ? (
              <span className="font-normal text-muted-foreground">{info.projectName} / </span>
            ) : null}
            {name}
          </h2>
          {info ? <BoardWorkspaceStatusBadge workspaceKey={info.key} /> : null}
          {info?.archived ? (
            <span className="shrink-0 rounded bg-muted px-1.5 py-px text-3xs text-muted-foreground">
              {t('orchestrationBoard.workspace.archived', 'Archived')}
            </span>
          ) : null}
        </div>
        {workspace?.path ? (
          <p
            className="mt-0.5 truncate font-mono text-2xs text-muted-foreground"
            title={workspace.path}
          >
            {workspace.path}
          </p>
        ) : null}
        {unresolved ? (
          <p className="mt-1 text-2xs text-muted-foreground">
            {t(
              'orchestrationBoard.workspace.unresolvedBody',
              'These sessions ran in a directory outside every Orca workspace, or Session History no longer lists them.'
            )}
          </p>
        ) : null}
        {workspace?.key && !info ? (
          <p className="mt-1 text-2xs text-muted-foreground">
            {t(
              'orchestrationBoard.workspace.removedBody',
              'This workspace is no longer in the workspace list.'
            )}
          </p>
        ) : null}
        {info?.comment.trim() ? (
          <p className="mt-1.5 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-foreground/90">
            {info.comment}
          </p>
        ) : null}
        {info ? <OrchestrationBoardReviewChecklist key={info.key} workspace={info} /> : null}
      </header>
      <div className="flex flex-col gap-2 px-5 py-3">
        {shown.map(renderEntry)}
        {folded.length > 0 ? (
          <>
            <button
              type="button"
              aria-expanded={foldOpen}
              onClick={() =>
                setOpenFolds((current) => {
                  const next = new Set(current)
                  if (!next.delete(group.key)) {
                    next.add(group.key)
                  }
                  return next
                })
              }
              className="inline-flex w-fit cursor-pointer items-center gap-1 rounded text-2xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {foldOpen ? (
                <ChevronDown className="size-3" aria-hidden />
              ) : (
                <ChevronRight className="size-3" aria-hidden />
              )}
              {t('orchestrationBoard.fold.stack', '{{count}} ended', {
                count: folded.length
              })}
            </button>
            {foldOpen ? folded.map(renderEntry) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}
