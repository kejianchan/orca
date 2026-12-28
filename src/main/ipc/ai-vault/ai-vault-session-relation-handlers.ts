import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { registerSessionRelationListHandler } from './ai-vault-session-relation-list'
import { registerReviewChecklistHandlers } from './ai-vault-review-checklist'
import {
  registerChatReviewsHandler,
  registerSessionHookBlockClearHandler,
  registerSessionRelationAcceptHandler,
  registerSessionRelationManualStateHandler
} from './ai-vault-session-relation-manual'

/** The Orchestration Board's handlers; each host passes its own userData so none needs Electron. */
export function registerOrchestrationBoardHandlers(
  ipc: IpcHandleRegistrar,
  getUserDataPath: () => string
): void {
  registerSessionRelationListHandler(ipc, getUserDataPath)
  registerSessionRelationManualStateHandler(ipc, getUserDataPath)
  registerSessionRelationAcceptHandler(ipc, getUserDataPath)
  registerChatReviewsHandler(ipc, getUserDataPath)
  registerSessionHookBlockClearHandler(ipc, getUserDataPath)
  registerReviewChecklistHandlers(ipc)
}
