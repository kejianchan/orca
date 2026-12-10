import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { SessionRelationManualStateResult } from '../../../shared/session-relations/session-relation-types'
import { getSessionRelationStore } from '../../session-relations/session-relation-store'
import { getSessionRelationDispatchDb } from '../../session-relations/session-relation-dispatch-source'
import { setSessionRelationManualCompleted } from '../../session-relations/session-relation-manual-state'

/** The Orchestration Board's "mark as completed" / undo; writes only the permanent relation record. */
export function registerSessionRelationManualStateHandler(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle(
    'aiVault:setSessionRelationManualState',
    (_event, args: unknown): Promise<SessionRelationManualStateResult> =>
      setSessionRelationManualCompleted(
        getSessionRelationDispatchDb(),
        getSessionRelationStore(app.getPath('userData')),
        args
      )
  )
}
