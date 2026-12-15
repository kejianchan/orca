import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type {
  ReviewChecklistsResult,
  ReviewDispatchOutcome,
  ReviewMarkOutcome
} from '../../../shared/session-relations/review-checklist-board'
import { getReviewChecklistStore } from '../../session-relations/review-checklist-store'
import { readReviewChecklistFiles } from '../../session-relations/review-checklist-scan'
import { getReviewChecklistRuntime } from '../../session-relations/review-checklist-runtime'
import {
  dispatchReviewEntries,
  markReviewEntries
} from '../../session-relations/review-checklist-dispatch'

/**
 * The Orchestration Board's review checklists: reading the reviewer bots' checklist files with the board's own
 * records about their entries, dispatching entries to a bot or a new agent, and the owner's "won't fix".
 */
export function registerReviewChecklistHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('aiVault:listReviewChecklists', async (): Promise<ReviewChecklistsResult> => {
    const runtime = getReviewChecklistRuntime()
    const [files, state] = await Promise.all([
      readReviewChecklistFiles(runtime?.readLinkedItems ?? null),
      getReviewChecklistStore(app.getPath('userData'))
        .list()
        .catch((error: unknown) => {
          console.warn('[orchestration-board] could not read review checklist state:', error)
          return {}
        })
    ])
    return { files, state }
  })
  ipc.handle(
    'aiVault:dispatchReviewEntries',
    (_event, args: unknown): Promise<ReviewDispatchOutcome> =>
      dispatchReviewEntries(
        getReviewChecklistRuntime(),
        getReviewChecklistStore(app.getPath('userData')),
        args
      )
  )
  ipc.handle('aiVault:markReviewEntries', (_event, args: unknown): Promise<ReviewMarkOutcome> =>
    markReviewEntries(getReviewChecklistStore(app.getPath('userData')), args)
  )
}
