import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronsUpDown, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { OrchestrationBoardNodeCard } from './OrchestrationBoardNodeCard'
import { BoardFoldStackCards, BoardFoldStackEdges } from './OrchestrationBoardFoldStack'
import type { BoardFoldStack } from './orchestration-board-fold'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import type { OrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'
import {
  BOARD_STATUSES,
  boardNodeMatches,
  isBoardFilterActive,
  walkBoardNode,
  type BoardFilter,
  type BoardRoot
} from './orchestration-board-model'
import {
  BOARD_NODE_HEIGHT,
  BOARD_NODE_WIDTH,
  boardEdges,
  boardViewportFit,
  layoutBoardTree
} from './orchestration-board-layout'
import { BOARD_STATUS_STYLE, boardStatusLabel } from './orchestration-board-status'
import { formatBoardAgo, formatBoardTokens } from './orchestration-board-format'

const NO_STACKS: ReadonlyMap<string, BoardFoldStack> = new Map()
const NO_WORKSPACES: ReadonlyMap<string, BoardNodeWorkspace> = new Map()
const NO_EXPAND = (): void => {}

const MIN_ZOOM = 0.3
const MAX_ZOOM = 1.6
const ZOOM_STEP = 1.15

type View = { zoom: number; tx: number; ty: number }

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

function ToolButton({
  label,
  onClick,
  children
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={onClick}
          aria-label={label}
          data-board-interactive=""
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** The relationship graph of one orchestration: pan by dragging, zoom by wheel, fold a subtree from its card. */
export function OrchestrationBoardGraph({
  root,
  now,
  filter,
  selectedId,
  collapsed,
  fitVersion,
  manualActions,
  foldStacks = NO_STACKS,
  workspaces = NO_WORKSPACES,
  onSelect,
  onToggleCollapse,
  onExpandAll,
  onExpandStack = NO_EXPAND
}: {
  root: BoardRoot
  now: number
  filter: BoardFilter
  selectedId: string | null
  collapsed: ReadonlySet<string>
  /** Bumped when the page wants the graph re-fitted (all expanded). */
  fitVersion: number
  manualActions: OrchestrationBoardManualActions
  /** Settled workers folded into one card per parent, by parent id; empty while folding is off. */
  foldStacks?: ReadonlyMap<string, BoardFoldStack>
  /** Per node id, the workspace the session runs in. */
  workspaces?: ReadonlyMap<string, BoardNodeWorkspace>
  onSelect: (id: string) => void
  onToggleCollapse: (id: string) => void
  onExpandAll: () => void
  onExpandStack?: (parentId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const viewportRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>({ zoom: 1, tx: 48, ty: 72 })
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ x: number; y: number } | null>(null)

  const layout = useMemo(
    () => layoutBoardTree(root.node, collapsed, foldStacks),
    [root.node, collapsed, foldStacks]
  )
  const edges = useMemo(() => boardEdges(root.node, layout), [root.node, layout])
  const filtering = isBoardFilterActive(filter)
  const nodes = useMemo(() => {
    const visible: BoardRoot['node'][] = []
    walkBoardNode(root.node, (node) => {
      if (layout.positions.has(node.id)) {
        visible.push(node)
      }
    })
    return visible
  }, [root.node, layout])
  const totalTokens = useMemo(() => {
    let sum = 0
    walkBoardNode(root.node, (node) => {
      sum += node.session?.totalTokens ?? 0
    })
    return sum
  }, [root.node])

  const layoutRef = useRef(layout)
  useLayoutEffect(() => {
    layoutRef.current = layout
  })
  const fit = useCallback((): void => {
    const viewport = viewportRef.current
    if (viewport) {
      setView(
        boardViewportFit(layoutRef.current, {
          width: viewport.clientWidth,
          height: viewport.clientHeight
        })
      )
    }
  }, [])
  // A different orchestration, or Expand all, starts on a fitted view.
  useLayoutEffect(() => {
    fit()
  }, [fit, root.node.id, fitVersion])

  // A passive listener cannot stop the page from scrolling, so the wheel is bound by hand.
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const rect = viewport.getBoundingClientRect()
      const px = event.clientX - rect.left
      const py = event.clientY - rect.top
      setView((current) => {
        const zoom = clampZoom(current.zoom * (event.deltaY < 0 ? 1.1 : 0.9))
        return {
          zoom,
          tx: px - ((px - current.tx) * zoom) / current.zoom,
          ty: py - ((py - current.ty) * zoom) / current.zoom
        }
      })
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [])

  const zoomBy = (factor: number): void =>
    setView((current) => ({ ...current, zoom: clampZoom(current.zoom * factor) }))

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
      key: 'handedOn',
      value: counts.handed_on,
      label: t('orchestrationBoard.summary.handedOn', 'Handed on'),
      tone: BOARD_STATUS_STYLE.handed_on.text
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
      ref={viewportRef}
      data-testid="orchestration-board-graph"
      className={cn(
        'relative min-h-0 min-w-0 flex-1 touch-none overflow-hidden bg-muted/20',
        dragging ? 'cursor-grabbing' : 'cursor-grab'
      )}
      onPointerDown={(event) => {
        // React bubbles events from portaled content (a card's context menu) up to here; only a press on the
        // canvas itself may pan, or the pointer capture taken below steals the menu item's click.
        if (
          event.button !== 0 ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target) ||
          (event.target instanceof Element && event.target.closest('[data-board-interactive]'))
        ) {
          return
        }
        dragRef.current = { x: event.clientX - view.tx, y: event.clientY - view.ty }
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (drag) {
          setView((current) => ({
            ...current,
            tx: event.clientX - drag.x,
            ty: event.clientY - drag.y
          }))
        }
      }}
      onPointerUp={() => {
        dragRef.current = null
        setDragging(false)
      }}
      onPointerCancel={() => {
        dragRef.current = null
        setDragging(false)
      }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.zoom})` }}
      >
        <svg
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
          width={1}
          height={1}
          aria-hidden
        >
          {edges.map(({ from, to }) => {
            const a = layout.positions.get(from.id)
            const b = layout.positions.get(to.id)
            if (!a || !b) {
              return null
            }
            const x1 = a.x + BOARD_NODE_WIDTH / 2
            const y1 = a.y + BOARD_NODE_HEIGHT
            const x2 = b.x + BOARD_NODE_WIDTH / 2
            const midY = (y1 + b.y) / 2
            const live =
              to.status === 'running' || to.status === 'waiting' || to.status === 'pending'
            const failed = to.status === 'failed'
            const dim = filtering && !boardNodeMatches(to, filter)
            return (
              <g key={to.id} className={cn(dim && 'opacity-20')}>
                <path
                  d={`M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${b.y}`}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray={live ? '5 5' : undefined}
                  className={cn(
                    live ? 'stroke-agent-working' : failed ? 'stroke-destructive' : 'stroke-border'
                  )}
                />
                {to.dispatchId && to.dispatchedAt ? (
                  <text x={x2 + 6} y={b.y - 8} fontSize={10} className="fill-muted-foreground">
                    {to.dispatchId} · {formatBoardAgo(to.dispatchedAt, now)}
                  </text>
                ) : null}
              </g>
            )
          })}
          <BoardFoldStackEdges layout={layout} />
        </svg>
        <BoardFoldStackCards
          layout={layout}
          stacks={foldStacks}
          filter={filtering ? filter : null}
          onExpand={onExpandStack}
        />
        {nodes.map((node) => {
          const position = layout.positions.get(node.id)
          return position ? (
            <OrchestrationBoardNodeCard
              key={node.id}
              node={node}
              x={position.x}
              y={position.y}
              now={now}
              selected={selectedId === node.id}
              dimmed={filtering && !boardNodeMatches(node, filter)}
              collapsed={collapsed.has(node.id)}
              workspace={workspaces.get(node.id) ?? null}
              manualBusy={node.dispatchId ? manualActions.busy.has(node.dispatchId) : false}
              onSelect={onSelect}
              onToggleCollapse={onToggleCollapse}
              onManualAct={manualActions.act}
            />
          ) : null
        })}
      </div>

      <div className="pointer-events-none absolute top-3 left-3 flex gap-1.5">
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
          className="absolute top-3 right-3 max-w-xs rounded-lg border border-status-warning-border bg-status-warning-background px-2.5 py-1.5 text-2xs text-status-warning-text"
        >
          {t(
            'orchestrationBoard.notice.older',
            'Live dispatch data for this orchestration has been cleaned up. Showing the permanent relation records and session history only.'
          )}
        </div>
      ) : null}

      <div
        data-board-interactive=""
        className="absolute bottom-3 left-3 flex flex-wrap gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-2xs text-muted-foreground"
      >
        {BOARD_STATUSES.map((status) => (
          <span key={status} className="inline-flex items-center gap-1">
            <span
              aria-hidden
              className={cn('size-1.5 rounded-full', BOARD_STATUS_STYLE[status].dot)}
            />
            {boardStatusLabel(status, t)}
          </span>
        ))}
      </div>

      <div
        data-board-interactive=""
        className="absolute right-3 bottom-3 flex gap-0.5 rounded-lg border border-border bg-card p-0.5"
      >
        <ToolButton
          label={t('orchestrationBoard.tools.zoomIn', 'Zoom in')}
          onClick={() => zoomBy(ZOOM_STEP)}
        >
          <ZoomIn className="size-3.5" />
        </ToolButton>
        <ToolButton
          label={t('orchestrationBoard.tools.zoomOut', 'Zoom out')}
          onClick={() => zoomBy(1 / ZOOM_STEP)}
        >
          <ZoomOut className="size-3.5" />
        </ToolButton>
        <ToolButton label={t('orchestrationBoard.tools.fit', 'Fit to canvas')} onClick={fit}>
          <Scan className="size-3.5" />
        </ToolButton>
        <ToolButton
          label={t('orchestrationBoard.tools.expandAll', 'Expand all')}
          onClick={onExpandAll}
        >
          <ChevronsUpDown className="size-3.5" />
        </ToolButton>
      </div>
    </div>
  )
}
