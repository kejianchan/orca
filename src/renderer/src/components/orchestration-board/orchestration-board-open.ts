import { useAppStore } from '@/store/index'
import type { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { boardNodeTitle, type BoardNode } from './orchestration-board-model'

type OpenableWorker = Parameters<typeof openOrchestrationWorker>[0]

export type BoardNodeOpenDeps = {
  /** Opens a worker through its Dispatch, as the worker tray does. */
  openWorker: (worker: OpenableWorker) => void
  /** Opens a chat-owned Session History row in its own chat tab. */
  openChat: (session: AiVaultSession) => void
  /** The workspace a terminal CLI conversation resumes in; null when none can take it. */
  cliResumeWorkspace: (session: AiVaultSession) => string | null
  resumeCli: (session: AiVaultSession, worktreeId: string) => void
  /** Told when a terminal CLI conversation has no workspace to resume in. */
  blocked: () => void
}

/** A worker opens by its Dispatch, which outlives Session History; a main session needs its Session History row. */
export function boardNodeOpenable(node: BoardNode): boolean {
  return Boolean(node.dispatchId || node.session)
}

/**
 * Opens what a board node is: a worker through its latest Dispatch (its chat tab, its live or reopened terminal,
 * else its read-only log or workspace), following its own /clear to the conversation it runs now; a main session
 * through Session History.
 *
 * A chat open is cancelled by any view change made while it is in flight, so nothing here switches the view after
 * starting one: the open reveals its own workspace and leaves the board.
 */
export function openBoardNode(node: BoardNode, deps: BoardNodeOpenDeps): void {
  const { session } = node
  if (node.dispatchId) {
    const cliWorkspace =
      session && !session.structuredSession ? deps.cliResumeWorkspace(session) : null
    deps.openWorker({
      dispatchId: node.dispatchId,
      title: boardNodeTitle(node),
      worktreeId: session?.structuredSession?.workspaceId ?? cliWorkspace,
      // Left to the Dispatch lookup, which resolves the worker's current conversation after /clear.
      chatSessionId: null,
      host: 'local'
    })
    return
  }
  if (!session) {
    return
  }
  if (session.structuredSession) {
    deps.openChat(session)
    return
  }
  const worktreeId = deps.cliResumeWorkspace(session)
  if (!worktreeId) {
    deps.blocked()
    return
  }
  // A terminal launch reveals its workspace only when another is active, so the board is left first; no chat open
  // is in flight to be cancelled by it.
  useAppStore.getState().setActiveView('terminal')
  deps.resumeCli(session, worktreeId)
}
