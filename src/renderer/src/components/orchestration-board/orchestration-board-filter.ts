import type { BoardNode, BoardStatus } from './orchestration-board-model'
import { boardNodeTitle } from './orchestration-board-node-title'

export type BoardFilter = { query: string; statuses: ReadonlySet<BoardStatus> }

export function isBoardFilterActive(filter: BoardFilter): boolean {
  return filter.query.trim() !== '' || filter.statuses.size > 0
}

export function boardNodeMatches(node: BoardNode, filter: BoardFilter): boolean {
  const query = filter.query.trim().toLowerCase()
  const queryMatches =
    query === '' ||
    [boardNodeTitle(node), node.session?.branch, node.session?.cwd, node.id].some((value) =>
      value?.toLowerCase().includes(query)
    )
  const statusMatches =
    filter.statuses.size === 0 || (node.status !== null && filter.statuses.has(node.status))
  return queryMatches && statusMatches
}
