import { memo } from 'react'
import { ChevronDown, CircleCheck, Folder, GitBranch, MessageSquare, Undo2 } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { BOARD_NODE_HEIGHT, BOARD_NODE_WIDTH } from './orchestration-board-layout'
import { boardAgentLabel, boardNodeTitle, type BoardNode } from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardNodeNotice, boardStatusLabel } from './orchestration-board-status'
import { formatBoardAgo, formatBoardTokens, parseBoardTime } from './orchestration-board-format'
import {
  boardManualOffer,
  boardOfferLabel,
  type BoardManualOffer
} from './orchestration-board-manual'
import { BoardAcceptanceTag } from './OrchestrationBoardAcceptanceTag'
import { BoardHookBlockTag } from './OrchestrationBoardHookBlockTag'
import { BoardManualTag } from './OrchestrationBoardManualTag'
import { BoardItemClosureTag } from './OrchestrationBoardItemClosureTag'
import { BoardNodeItemChip, BoardNodeWorkerHint } from './OrchestrationBoardNodeFacts'
import { boardWorkerHint } from './orchestration-board-worker-hint'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import { BoardWorkspaceTag } from './OrchestrationBoardWorkspaceTag'

type Props = {
  node: BoardNode
  x: number
  y: number
  now: number
  selected: boolean
  dimmed: boolean
  collapsed: boolean
  /** Where the session runs; absent when neither its chat nor its directory places it. */
  workspace?: BoardNodeWorkspace | null
  /** True while this node's manual mark is being saved. */
  manualBusy: boolean
  onSelect: (id: string) => void
  onToggleCollapse: (id: string) => void
  onManualAct: (dispatchId: string, offer: BoardManualOffer) => void
}

/** One conversation on the graph: the card selects it; the chevron under it folds its workers. */
export const OrchestrationBoardNodeCard = memo(function OrchestrationBoardNodeCard({
  node,
  x,
  y,
  now,
  selected,
  dimmed,
  collapsed,
  workspace = null,
  manualBusy,
  onSelect,
  onToggleCollapse,
  onManualAct
}: Props): React.JSX.Element {
  const t = useTranslate()
  const { session } = node
  const title = boardNodeTitle(node)
  const lastActivity =
    parseBoardTime(session?.updatedAt ?? session?.modifiedAt) ?? node.dispatchedAt
  const styles = node.status ? BOARD_STATUS_STYLE[node.status] : null
  const { dispatchId } = node
  const offer = dispatchId ? boardManualOffer(node, t) : null
  const workerHint = boardWorkerHint(node, now, t)
  const notice = boardNodeNotice(node, t)
  // The card's height is fixed, so the notice takes the branch and workspace rows; the drawer still shows both.
  const noticeRow =
    notice && styles ? (
      <span className={cn('mt-1.5 line-clamp-2 w-full text-2xs', styles.text)} title={notice}>
        {notice}
      </span>
    ) : null
  const cardButton = (
    <button
      type="button"
      onClick={() => onSelect(node.id)}
      aria-pressed={selected}
      aria-label={title}
      className={cn(
        'relative flex size-full cursor-pointer flex-col overflow-hidden rounded-lg border bg-card px-3 py-2.5 text-left text-card-foreground transition-[border-color,box-shadow,opacity]',
        'hover:border-muted-foreground/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        selected ? 'border-ring ring-2 ring-ring/30' : 'border-border',
        node.parentId === null && !selected && 'border-foreground/25 bg-muted/40',
        dimmed && 'opacity-30'
      )}
    >
      {styles ? (
        <span
          aria-hidden
          className={cn('absolute top-2.5 bottom-2.5 left-0 w-[3px] rounded-r', styles.stripe)}
        />
      ) : null}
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
            {node.hookBlock ? <BoardHookBlockTag block={node.hookBlock} /> : null}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            {t('orchestrationBoard.rootLabel', 'Main session')}
            {node.hookBlock ? <BoardHookBlockTag block={node.hookBlock} /> : null}
          </span>
        )}
        {/* The worker's live status takes the model's place; the drawer still shows the model. */}
        {workerHint ? (
          <BoardNodeWorkerHint hint={workerHint} />
        ) : session?.model ? (
          <>
            <span aria-hidden>·</span>
            <span className="min-w-0 truncate">{session.model}</span>
          </>
        ) : null}
      </span>
      {session ? (
        <>
          {noticeRow ?? (
            <>
              <span className="mt-1.5 flex w-full items-center gap-1.5 text-2xs text-muted-foreground">
                <GitBranch className="size-3 shrink-0" aria-hidden />
                <span className="min-w-0 truncate font-mono" title={session.branch ?? undefined}>
                  {session.branch ?? '—'}
                </span>
              </span>
              {workspace ? (
                <span className="mt-1 flex w-full items-center text-2xs text-muted-foreground">
                  <BoardWorkspaceTag workspace={workspace} />
                </span>
              ) : (
                <span className="mt-1 flex w-full items-center gap-1.5 text-2xs text-muted-foreground">
                  <Folder className="size-3 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate font-mono" title={session.cwd ?? undefined}>
                    {session.cwd ?? '—'}
                  </span>
                </span>
              )}
            </>
          )}
          <span className="mt-auto flex w-full items-center justify-between gap-2 border-t border-border pt-1.5 text-2xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1 truncate">
              <MessageSquare className="size-3 shrink-0" aria-hidden />
              {session.messageCount} · {formatBoardTokens(session.totalTokens)}{' '}
              {t('orchestrationBoard.node.tokensShort', 'tok')}
            </span>
            {lastActivity ? (
              <span className="shrink-0">{formatBoardAgo(lastActivity, now)}</span>
            ) : null}
          </span>
        </>
      ) : (
        <>
          <span className="mt-1.5 text-2xs text-muted-foreground">
            {t('orchestrationBoard.node.notInHistory', 'Not in Session History')}
          </span>
          {noticeRow ??
            (workspace ? (
              <span className="mt-1 flex w-full items-center text-2xs text-muted-foreground">
                <BoardWorkspaceTag workspace={workspace} />
              </span>
            ) : null)}
        </>
      )}
    </button>
  )
  const menu =
    offer && dispatchId && offer.kind !== 'none' ? (
      <ContextMenu>
        <ContextMenuTrigger asChild>{cardButton}</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            disabled={manualBusy || offer.kind === 'blocked'}
            onSelect={() => onManualAct(dispatchId, offer)}
          >
            {offer.kind === 'unaccept' || offer.kind === 'unmark' ? (
              <Undo2 aria-hidden />
            ) : (
              <CircleCheck aria-hidden />
            )}
            {boardOfferLabel(offer, t)}
          </ContextMenuItem>
          {offer.kind === 'blocked' ? (
            <ContextMenuLabel className="max-w-64 whitespace-normal">
              {offer.reason}
            </ContextMenuLabel>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
    ) : (
      cardButton
    )
  return (
    <div
      data-board-interactive=""
      className="absolute"
      style={{ left: x, top: y, width: BOARD_NODE_WIDTH, height: BOARD_NODE_HEIGHT }}
    >
      {menu}
      {node.children.length > 0 ? (
        <button
          type="button"
          onClick={() => onToggleCollapse(node.id)}
          aria-expanded={!collapsed}
          aria-label={
            collapsed
              ? t('orchestrationBoard.node.expand', 'Expand {{count}} sub-sessions', {
                  count: node.children.length
                })
              : t('orchestrationBoard.node.collapse', 'Collapse sub-sessions')
          }
          className="absolute bottom-0 left-1/2 flex h-5 min-w-5 -translate-x-1/2 translate-y-1/2 cursor-pointer items-center justify-center gap-0.5 rounded-full border border-border bg-card px-1 text-3xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {collapsed ? (
            <span>+{node.children.length}</span>
          ) : (
            <ChevronDown className="size-3" aria-hidden />
          )}
        </button>
      ) : null}
    </div>
  )
})
