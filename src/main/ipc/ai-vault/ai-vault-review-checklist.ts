import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type {
  ReviewChecklistsResult,
  ReviewDispatchOutcome,
  ReviewMarkOutcome
} from '../../../shared/session-relations/review-checklist-board'
import { getReviewChecklistDb } from '../../session-relations/review-checklist-db'
import { readReviewBoard } from '../../session-relations/review-checklist-read'
import { getReviewChecklistRuntime } from '../../session-relations/review-checklist-runtime'
import {
  dispatchReviewEntries,
  markReviewEntries
} from '../../session-relations/review-checklist-dispatch'

/**
 * The Orchestration Board's review checklists: the revisions Orca keeps (submitted with `orca review-checklist` or
 * imported from a reviewer bot's files) with the board's own records about their entries, dispatching entries to a
 * bot or a new agent, and the owner's "won't fix".
 */
export function registerReviewChecklistHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('aiVault:listReviewChecklists', (): Promise<ReviewChecklistsResult> =>
    readReviewBoard(
      getReviewChecklistDb(),
      getReviewChecklistRuntime()?.readLinkedItems ?? null,
      undefined,
      getReviewChecklistRuntime()?.workspaceDirOf ?? null
    )
  )
  ipc.handle(
    'aiVault:dispatchReviewEntries',
    (_event, args: unknown): Promise<ReviewDispatchOutcome> =>
      dispatchReviewEntries(getReviewChecklistRuntime(), getReviewChecklistDb(), args)
  )
  ipc.handle('aiVault:markReviewEntries', (_event, args: unknown): ReviewMarkOutcome =>
    markReviewEntries(getReviewChecklistDb(), args)
  )
}
