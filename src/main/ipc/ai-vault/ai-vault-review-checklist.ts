import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type {
  BoardDispatchDismissResult,
  BoardDispatchRecord,
  BoardDispatchResendOutcome
} from '../../../shared/session-relations/board-dispatch'
import type {
  ReviewChecklistsResult,
  ReviewDispatchOutcome,
  ReviewMarkOutcome
} from '../../../shared/session-relations/review-checklist-board'
import { getReviewChecklistDb } from '../../session-relations/review-checklist-db'
import { readReviewBoard } from '../../session-relations/review-checklist-read'
import { getReviewChecklistRuntime } from '../../session-relations/review-checklist-runtime'
import { getBoardDispatchReconciler } from '../../session-relations/board-dispatch-reconciler'
import {
  dispatchReviewEntries,
  markReviewEntries
} from '../../session-relations/review-checklist-dispatch'
import { resendBoardDispatch } from '../../session-relations/review-checklist-send'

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
      dispatchReviewEntries(
        getReviewChecklistRuntime(),
        getReviewChecklistDb(),
        args,
        Date.now,
        getBoardDispatchReconciler()
      )
  )
  ipc.handle(
    'aiVault:listBoardDispatches',
    (): BoardDispatchRecord[] => getBoardDispatchReconciler()?.list() ?? []
  )
  ipc.handle(
    'aiVault:resendBoardDispatch',
    (_event, args: unknown): Promise<BoardDispatchResendOutcome> =>
      resendBoardDispatch(
        getReviewChecklistRuntime(),
        getReviewChecklistDb(),
        getBoardDispatchReconciler(),
        args
      )
  )
  ipc.handle(
    'aiVault:dismissBoardDispatchBlock',
    async (_event, id: unknown): Promise<BoardDispatchDismissResult> => ({
      ok: true,
      found: typeof id === 'string' && ((await getBoardDispatchReconciler()?.dismiss(id)) ?? false)
    })
  )
  ipc.handle('aiVault:markReviewEntries', (_event, args: unknown): ReviewMarkOutcome =>
    markReviewEntries(getReviewChecklistDb(), args)
  )
}
