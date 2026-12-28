import type { BoardNode } from './orchestration-board-model'

function shortId(sessionId: string): string {
  return sessionId.length > 8 ? sessionId.slice(0, 8) : sessionId
}

export function boardNodeTitle(node: BoardNode): string {
  const title = node.session?.title.trim()
  return title ? title : shortId(node.id)
}
