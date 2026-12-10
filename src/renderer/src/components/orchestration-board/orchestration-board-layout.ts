import { walkBoardNode, type BoardNode } from './orchestration-board-model'

export const BOARD_NODE_WIDTH = 232
export const BOARD_NODE_HEIGHT = 128
const BOARD_GAP_X = 28
const BOARD_GAP_Y = 64

export type BoardLayout = {
  positions: Map<string, { x: number; y: number }>
  width: number
  height: number
}

/** Top-down tidy tree: leaves take successive columns, a parent centers over its visible children. */
export function layoutBoardTree(root: BoardNode, collapsed: ReadonlySet<string>): BoardLayout {
  const positions = new Map<string, { x: number; y: number }>()
  let cursor = 0
  let maxDepth = 0
  const visit = (node: BoardNode, depth: number): void => {
    maxDepth = Math.max(maxDepth, depth)
    const y = depth * (BOARD_NODE_HEIGHT + BOARD_GAP_Y)
    const children = collapsed.has(node.id) ? [] : node.children
    if (children.length === 0) {
      positions.set(node.id, { x: cursor * (BOARD_NODE_WIDTH + BOARD_GAP_X), y })
      cursor++
      return
    }
    for (const child of children) {
      visit(child, depth + 1)
    }
    const xs = children.map((child) => positions.get(child.id)?.x ?? 0)
    positions.set(node.id, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y })
  }
  visit(root, 0)
  return {
    positions,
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
  viewport: { width: number; height: number }
): { zoom: number; tx: number; ty: number } {
  const margin = 48
  const zoom = Math.min(
    1.1,
    Math.max(
      0.3,
      Math.min(
        (viewport.width - margin * 2) / layout.width,
        (viewport.height - margin * 2 - 56) / (layout.height + 24)
      )
    )
  )
  return {
    zoom,
    tx: (viewport.width - layout.width * zoom) / 2,
    ty: 72
  }
}
