import {
  walkBoardNode,
  type BoardFilter,
  type BoardNode,
  type BoardRoot,
  type BoardStatus
} from './orchestration-board-model'
import { boardNodeNeedsAttention } from './orchestration-board-delivery-review'

/** Statuses that need nothing more from anyone: what "Hide ended" folds away. */
export function isBoardSettledStatus(status: BoardStatus | null): boolean {
  return (
    status === 'completed' ||
    status === 'closed' ||
    status === 'reported' ||
    status === 'stopped' ||
    status === 'handed_on'
  )
}

/** A worker whose whole subtree is settled; a settled worker with an open descendant stays, so that path shows. */
export function isBoardSubtreeSettled(node: BoardNode): boolean {
  return (
    isBoardSettledStatus(node.status) &&
    !boardNodeNeedsAttention(node) &&
    node.children.every(isBoardSubtreeSettled)
  )
}

/** The settled workers folded into one placeholder card under their parent. */
export type BoardFoldStack = {
  parentId: string
  /** The parent's direct children the card stands for, in their order. */
  nodes: BoardNode[]
  /** How many sessions the card hides, their descendants included. */
  hidden: number
}

function subtreeIds(node: BoardNode): string[] {
  const ids: string[] = []
  walkBoardNode(node, (visited) => ids.push(visited.id))
  return ids
}

/**
 * Per parent, the settled child subtrees the graph shows as one "N ended" card. A parent the person unfolded,
 * and a subtree holding a node that must stay visible (the selected one, a search hit), are left as they are.
 */
export function boardFoldStacks(
  root: BoardNode,
  options: { expanded: ReadonlySet<string>; keepVisible: ReadonlySet<string> }
): Map<string, BoardFoldStack> {
  const stacks = new Map<string, BoardFoldStack>()
  // A folded subtree is not drawn, so nothing inside it is folded again.
  const visit = (parent: BoardNode): void => {
    let stack: BoardFoldStack | null = null
    for (const child of parent.children) {
      const ids =
        options.expanded.has(parent.id) || !isBoardSubtreeSettled(child) ? null : subtreeIds(child)
      if (!ids || ids.some((id) => options.keepVisible.has(id))) {
        visit(child)
        continue
      }
      stack ??= { parentId: parent.id, nodes: [], hidden: 0 }
      stack.nodes.push(child)
      stack.hidden += ids.length
    }
    if (stack) {
      stacks.set(parent.id, stack)
    }
  }
  visit(root)
  return stacks
}

/** Folding applies unless it is off, or the status filter asks for settled workers by name. */
export function isBoardFoldActive(hideCompleted: boolean, filter: BoardFilter): boolean {
  return hideCompleted && ![...filter.statuses].some(isBoardSettledStatus)
}

/** A main session whose workers are all settled: nothing in it needs a person. */
export function isBoardRootAllSettled(root: BoardRoot): boolean {
  const { counts } = root
  const settled =
    counts.completed + counts.closed + counts.reported + counts.stopped + counts.handed_on
  return root.attention === 0 && settled > 0 && settled + counts.archived === root.descendantCount
}
