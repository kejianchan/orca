import { walkBoardNode, type BoardNode } from './orchestration-board-model'
import type { BoardFoldStack } from './orchestration-board-fold'

export const BOARD_NODE_WIDTH = 232
export const BOARD_NODE_HEIGHT = 128
/** A folded stack of settled workers takes a node's column but only this much height. */
export const BOARD_STACK_HEIGHT = 44
const BOARD_GAP_X = 28
const BOARD_GAP_Y = 64

export type BoardLayout = {
  positions: Map<string, { x: number; y: number }>
  /** Where each parent's folded stack card sits, by parent id. */
  stackPositions: Map<string, { x: number; y: number }>
  width: number
  height: number
}

const NO_STACKS: ReadonlyMap<string, BoardFoldStack> = new Map()

/**
 * Top-down tidy tree: leaves take successive columns, a parent centers over its visible children. A parent's folded
 * stack replaces the children it stands for and takes one column after the shown ones.
 */
export function layoutBoardTree(
  root: BoardNode,
  collapsed: ReadonlySet<string>,
  stacks: ReadonlyMap<string, BoardFoldStack> = NO_STACKS
): BoardLayout {
  const positions = new Map<string, { x: number; y: number }>()
  const stackPositions = new Map<string, { x: number; y: number }>()
  let cursor = 0
  let maxDepth = 0
  const visit = (node: BoardNode, depth: number): void => {
    maxDepth = Math.max(maxDepth, depth)
    const y = depth * (BOARD_NODE_HEIGHT + BOARD_GAP_Y)
    const stack = collapsed.has(node.id) ? undefined : stacks.get(node.id)
    const folded = new Set(stack?.nodes.map((child) => child.id))
    const children = collapsed.has(node.id)
      ? []
      : node.children.filter((child) => !folded.has(child.id))
    if (children.length === 0 && !stack) {
      positions.set(node.id, { x: cursor * (BOARD_NODE_WIDTH + BOARD_GAP_X), y })
      cursor++
      return
    }
    for (const child of children) {
      visit(child, depth + 1)
    }
    const xs = children.map((child) => positions.get(child.id)?.x ?? 0)
    if (stack) {
      maxDepth = Math.max(maxDepth, depth + 1)
      const x = cursor * (BOARD_NODE_WIDTH + BOARD_GAP_X)
      stackPositions.set(node.id, { x, y: (depth + 1) * (BOARD_NODE_HEIGHT + BOARD_GAP_Y) })
      xs.push(x)
      cursor++
    }
    positions.set(node.id, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y })
  }
  visit(root, 0)
  return {
    positions,
    stackPositions,
    width: Math.max(cursor, 1) * (BOARD_NODE_WIDTH + BOARD_GAP_X) - BOARD_GAP_X,
    height: (maxDepth + 1) * (BOARD_NODE_HEIGHT + BOARD_GAP_Y) - BOARD_GAP_Y
  }
}

export type BoardEdge = { from: BoardNode; to: BoardNode }

/** Parent→child links between nodes that are both laid out. */
export function boardEdges(root: BoardNode, layout: BoardLayout): BoardEdge[] {
  const edges: BoardEdge[] = []
  walkBoardNode(root, (node) => {
    if (!layout.positions.has(node.id)) {
      return
    }
    for (const child of node.children) {
      if (layout.positions.has(child.id)) {
        edges.push({ from: node, to: child })
      }
    }
  })
  return edges
}

export function boardViewportFit(
  layout: BoardLayout,
  viewport: { width: number; height: number },
  /** Where the graph starts, below the counts laid over it (they wrap on a narrow canvas). */
  top = 72
): { zoom: number; tx: number; ty: number } {
  const margin = 48
  const zoom = Math.min(
    1.1,
    Math.max(
      0.3,
      Math.min(
        (viewport.width - margin * 2) / layout.width,
        (viewport.height - margin * 2 - 56 - (top - 72)) / (layout.height + 24)
      )
    )
  )
  return {
    zoom,
    tx: (viewport.width - layout.width * zoom) / 2,
    ty: top
  }
}
