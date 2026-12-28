import { BrowserWindow } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { SessionHookBlockClearResult } from '../../../shared/session-relations/session-hook-block'
import type {
  SessionRelationAcceptResult,
  SessionRelationManualStateResult
} from '../../../shared/session-relations/session-relation-types'
import { getSessionRelationStore } from '../../session-relations/session-relation-store'
import { getSessionRelationDispatchDb } from '../../session-relations/session-relation-dispatch-source'
import { setSessionRelationManualCompleted } from '../../session-relations/session-relation-manual-state'
import { getBoardWorkspaceStatusStore } from '../../session-relations/board-workspace-status-store'
import {
  isBoardWorkspaceStatusArgs,
  setBoardWorkspaceStatusFromBoard
} from '../../session-relations/board-workspace-status-set'
import { getBoardHookBlockStore } from '../../session-relations/board-hook-block-store'
import { liveHookBlockProviderIds } from '../../session-relations/session-hook-block-provider-ids'
import {
  acceptSessionRelationDispatch,
  parseAcceptArgs
} from '../../session-relations/session-relation-accept'
import { onChatReviewsChanged, readChatReviews } from '../../session-relations/chat-reviews'
import {
  CHAT_REVIEWS_CHANGED_CHANNEL,
  parseChatReviewsArgs,
  type ChatReviews
} from '../../../shared/session-relations/dispatch-review-types'

/**
 * The Orchestration Board's manual writes: "mark as completed" / undo, which writes only the permanent relation record,
 * and picking a workspace's board status, which writes only the board's own status file.
 */
export function registerSessionRelationManualStateHandler(
  ipc: IpcHandleRegistrar,
  getUserDataPath: () => string
): void {
  ipc.handle(
    'aiVault:setSessionRelationManualState',
    (_event, args: unknown): Promise<SessionRelationManualStateResult> =>
      isBoardWorkspaceStatusArgs(args)
        ? setBoardWorkspaceStatusFromBoard(getBoardWorkspaceStatusStore(getUserDataPath()), args)
        : setSessionRelationManualCompleted(
            getSessionRelationDispatchDb(),
            getSessionRelationStore(getUserDataPath()),
            args
          )
  )
}

/**
 * The Orchestration Board's Accept / undo for a finished dispatch that waited on review or a reply. The person at the
 * board is the user, so no Run is checked; the dispatch's real state is re-read before anything is written.
 */
export function registerSessionRelationAcceptHandler(
  ipc: IpcHandleRegistrar,
  getUserDataPath: () => string
): void {
  ipc.handle(
    'aiVault:acceptSessionRelationDispatch',
    async (_event, args: unknown): Promise<SessionRelationAcceptResult> => {
      const parsed = parseAcceptArgs(args)
      if (!parsed) {
        return { ok: false, reason: 'unknown' }
      }
      const { chatSessionId, ...request } = parsed
      return acceptSessionRelationDispatch(
        getSessionRelationDispatchDb(),
        getSessionRelationStore(getUserDataPath()),
        {
          ...request,
          by: 'board',
          source: 'board',
          // A person's click: the chat shows where, and its bot is still told about an undo.
          ...(chatSessionId ? { chat: { sessionId: chatSessionId, agent: false } } : {})
        }
      )
    }
  )
}

/** The Orchestration Board's dismiss of a session's hook block; writes only the board's own hook block file. */
export function registerSessionHookBlockClearHandler(
  ipc: IpcHandleRegistrar,
  getUserDataPath: () => string
): void {
  ipc.handle(
    'aiVault:clearSessionHookBlock',
    async (_event, sessionId: unknown): Promise<SessionHookBlockClearResult> => {
      const store = getBoardHookBlockStore(getUserDataPath())
      await store.ready
      // The board sends a provider session id; the store is keyed by the Orca session id. Either is accepted.
      return {
        ok: true,
        cleared:
          typeof sessionId === 'string' &&
          store.clear(liveHookBlockProviderIds.orcaIdOf(sessionId) ?? sessionId)
      }
    }
  )
}

/** The chat's waiting list and the state of the rows it shows; the person's own chats on this computer. */
export function registerChatReviewsHandler(
  ipc: IpcHandleRegistrar,
  getUserDataPath: () => string
): void {
  onChatReviewsChanged(() => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(CHAT_REVIEWS_CHANGED_CHANNEL)
      }
    }
  })
  ipc.handle('aiVault:readChatReviews', (_event, args: unknown): Promise<ChatReviews> => {
    const parsed = parseChatReviewsArgs(args)
    return parsed
      ? readChatReviews(getSessionRelationStore(getUserDataPath()), parsed)
      : Promise.resolve({ own: [], others: [], moreOthers: 0, recorded: {} })
  })
}
