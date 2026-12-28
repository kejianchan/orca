import { AUTO_FOLLOW_UP_TITLE } from '../../../../shared/session-relations/auto-follow-up-title'
import type { BoardNode } from './orchestration-board-model'

function shortId(sessionId: string): string {
  return sessionId.length > 8 ? sessionId.slice(0, 8) : sessionId
}

export function boardNodeTitle(node: BoardNode): string {
  const title = node.session?.title.trim()
  if (title === AUTO_FOLLOW_UP_TITLE) {
    return node.autoFollowUpTitle ?? title
  }
  return title ? title : shortId(node.id)
}
