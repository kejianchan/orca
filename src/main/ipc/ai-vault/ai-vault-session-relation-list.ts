import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { SessionRelationsResult } from '../../../shared/session-relations/session-relation-types'
import { getSessionRelationStore } from '../../session-relations/session-relation-store'
import { getSessionRelationDispatchDb } from '../../session-relations/session-relation-dispatch-source'
import { listSessionRelationsWithLiveState } from '../../session-relations/session-relation-dispatch-state'
import { getBoardWorkspaceStatusStore } from '../../session-relations/board-workspace-status-store'
import { sessionRelationChatWorkspace } from '../../session-relations/session-relation-chat-workspace'
import { getBoardHookBlockStore } from '../../session-relations/board-hook-block-store'
import { attachSessionHookBlocks } from '../../session-relations/session-hook-block-board'
import {
  attachSessionRelationBoardFacts,
  getSessionRelationBoardSource
} from '../../session-relations/session-relation-board-facts'

/**
 * The Orchestration Board's read: every relation with its dispatch's live state, worker status and linked items, plus
 * the board's own workspace statuses.
 */
export function registerSessionRelationListHandler(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('aiVault:listSessionRelations', async (): Promise<SessionRelationsResult> => {
    const userData = app.getPath('userData')
    const result = await attachSessionRelationBoardFacts(
      await listSessionRelationsWithLiveState(
        getSessionRelationDispatchDb(),
        getSessionRelationStore(userData),
        sessionRelationChatWorkspace
      ),
      getSessionRelationBoardSource()
    )
    const workspaceStatuses = await getBoardWorkspaceStatusStore(userData)
      .list()
      .catch((error: unknown) => {
        console.warn('[orchestration-board] could not read workspace statuses:', error)
        return {}
      })
    return {
      ...(await attachSessionHookBlocks(
        result,
        getBoardHookBlockStore(userData),
        sessionRelationChatWorkspace
      )),
      workspaceStatuses
    }
  })
}
