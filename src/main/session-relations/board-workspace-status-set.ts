import { isBoardWorkspaceStatusId } from '../../shared/session-relations/board-workspace-status'
import type { BoardWorkspaceStatusId } from '../../shared/session-relations/board-workspace-status'
import type { SessionRelationManualStateResult } from '../../shared/session-relations/session-relation-types'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'
import type { BoardWorkspaceStatusStore } from './board-workspace-status-store'

const MAX_WORKSPACE_ID_LENGTH = 4096

/** The board's "pick a workspace status" payload, checked; null when the args are anything else. */
export function parseBoardWorkspaceStatusArgs(
  args: unknown
): { workspaceId: string; status: BoardWorkspaceStatusId } | null {
  if (typeof args !== 'object' || args === null || !('workspaceId' in args)) {
    return null
  }
  const rawId = args.workspaceId
  const status = 'boardStatus' in args ? args.boardStatus : undefined
  if (
    typeof rawId !== 'string' ||
    rawId.length > MAX_WORKSPACE_ID_LENGTH ||
    !isBoardWorkspaceStatusId(status)
  ) {
    return null
  }
  const workspaceId = normalizeSessionRelationWorkspaceId(rawId)
  return workspaceId ? { workspaceId, status } : null
}

/** True when the args are a workspace-status pick (well formed or not), so the dispatch path never sees them. */
export function isBoardWorkspaceStatusArgs(args: unknown): boolean {
  return typeof args === 'object' && args !== null && 'workspaceId' in args
}

/** Records the workspace status a person picked on the Orchestration Board. */
export async function setBoardWorkspaceStatusFromBoard(
  store: BoardWorkspaceStatusStore,
  args: unknown,
  now: number = Date.now()
): Promise<SessionRelationManualStateResult> {
  const parsed = parseBoardWorkspaceStatusArgs(args)
  if (!parsed) {
    return { ok: false, reason: 'unknown' }
  }
  return (await store.set(parsed.workspaceId, parsed.status, 'board', now))
    ? { ok: true }
    : { ok: false, reason: 'unknown' }
}
