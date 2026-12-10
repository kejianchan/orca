import { CircleCheck } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOARD_NODE_HEIGHT,
  BOARD_NODE_WIDTH,
  BOARD_STACK_HEIGHT,
  type BoardLayout
} from './orchestration-board-layout'
import { boardNodeMatches, boardNodeTitle, type BoardFilter } from './orchestration-board-model'
import type { BoardFoldStack } from './orchestration-board-fold'

/** The card standing in for a parent's settled workers; clicking it shows them. */
export function OrchestrationBoardFoldStack({
  stack,
  x,
  y,
  dimmed,
  onExpand
}: {
  stack: BoardFoldStack
  x: number
  y: number
  dimmed: boolean
  onExpand: (parentId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const titles = stack.nodes.map(boardNodeTitle).join(', ')
  const label = t('orchestrationBoard.fold.stack', '{{count}} completed', { count: stack.hidden })
  return (
    <div
      data-board-interactive=""
      className="absolute"
      style={{ left: x, top: y, width: BOARD_NODE_WIDTH, height: BOARD_STACK_HEIGHT }}
    >
      <button
        type="button"
        onClick={() => onExpand(stack.parentId)}
        title={titles}
        aria-label={t('orchestrationBoard.fold.expandStack', 'Show {{count}} completed sessions', {
          count: stack.hidden
        })}
        className={cn(
          'flex size-full cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border bg-card/60 px-3 text-left text-xs text-muted-foreground transition-[border-color,opacity] hover:border-muted-foreground/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          dimmed && 'opacity-30'
        )}
      >
        <CircleCheck className="size-3.5 shrink-0 text-status-success" aria-hidden />
        <span className="shrink-0 font-medium">{label}</span>
        <span className="min-w-0 flex-1 truncate text-2xs">{titles}</span>
      </button>
    </div>
  )
}

/** The dotted links from each parent to its folded stack, drawn inside the graph's edge layer. */
export function BoardFoldStackEdges({ layout }: { layout: BoardLayout }): React.JSX.Element {
  return (
    <>
      {[...layout.stackPositions].map(([parentId, b]) => {
        const a = layout.positions.get(parentId)
        if (!a) {
          return null
        }
        const x1 = a.x + BOARD_NODE_WIDTH / 2
        const y1 = a.y + BOARD_NODE_HEIGHT
        const x2 = b.x + BOARD_NODE_WIDTH / 2
        const midY = (y1 + b.y) / 2
        return (
          <path
            key={`stack:${parentId}`}
            d={`M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${b.y}`}
            fill="none"
            strokeWidth={1.5}
            strokeDasharray="2 4"
            className="stroke-border"
          />
        )
      })}
    </>
  )
}

/** Every laid-out stack card; with a filter on, a stack none of whose workers match is dimmed like a node. */
export function BoardFoldStackCards({
  layout,
  stacks,
  filter,
  onExpand
}: {
  layout: BoardLayout
  stacks: ReadonlyMap<string, BoardFoldStack>
  filter: BoardFilter | null
  onExpand: (parentId: string) => void
}): React.JSX.Element {
  return (
    <>
      {[...layout.stackPositions].map(([parentId, position]) => {
        const stack = stacks.get(parentId)
        return stack ? (
          <OrchestrationBoardFoldStack
            key={`stack:${parentId}`}
            stack={stack}
            x={position.x}
            y={position.y}
            dimmed={filter !== null && !stack.nodes.some((node) => boardNodeMatches(node, filter))}
            onExpand={onExpand}
          />
        ) : null
      })}
    </>
  )
}
