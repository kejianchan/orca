import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { SessionRelationsResult } from '../../../shared/session-relations/session-relation-types'
import { getSessionRelationStore } from '../../session-relations/session-relation-store'
import { getSessionRelationDispatchDb } from '../../session-relations/session-relation-dispatch-source'
import { listSessionRelationsWithLiveState } from '../../session-relations/session-relation-dispatch-state'
import { sessionRelationChatWorkspace } from '../../session-relations/session-relation-chat-workspace'
import {
  attachSessionRelationBoardFacts,
  getSessionRelationBoardSource
} from '../../session-relations/session-relation-board-facts'

/** The Orchestration Board's read: every relation with its dispatch's live state, worker status and linked items. */
export function registerSessionRelationListHandler(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('aiVault:listSessionRelations', async (): Promise<SessionRelationsResult> =>
    attachSessionRelationBoardFacts(
      await listSessionRelationsWithLiveState(
        getSessionRelationDispatchDb(),
        getSessionRelationStore(app.getPath('userData')),
        sessionRelationChatWorkspace
      ),
      getSessionRelationBoardSource()
    )
  )
}
