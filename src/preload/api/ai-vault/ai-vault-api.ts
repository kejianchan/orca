import type {
  ChatReviews,
  ChatReviewsArgs
} from '../../../shared/session-relations/dispatch-review-types'
import type { SessionHookBlockClearResult } from '../../../shared/session-relations/session-hook-block'
import type {
  SessionRelationAcceptArgs,
  SessionRelationAcceptResult,
  SessionRelationManualStateArgs,
  SessionRelationManualStateResult,
  SessionRelationsResult
} from '../../../shared/session-relations/session-relation-types'
import type {
  BoardDispatchBlockedEvent,
  BoardDispatchDismissResult,
  BoardDispatchRecord,
  BoardDispatchResendArgs,
  BoardDispatchResendOutcome
} from '../../../shared/session-relations/board-dispatch'
import type {
  ReviewChecklistsResult,
  ReviewDispatchArgs,
  ReviewDispatchOutcome,
  ReviewMarkArgs,
  ReviewMarkOutcome
} from '../../../shared/session-relations/review-checklist-board'
import type {
  AiVaultSearchRequest,
  AiVaultSearchResponse,
  AiVaultSearchStatus
} from '../../../shared/ai-vault/search/ai-vault-search-types'
import type {
  AiVaultDeleteSessionArgs,
  AiVaultDeleteSessionResult
} from '../../../shared/ai-vault/contracts/ai-vault-session-deletion'
import type {
  AiVaultSessionHandoffArgs,
  AiVaultSessionHandoffResult
} from '../../../shared/ai-vault/contracts/ai-vault-session-handoff'
import type {
  AiVaultFirstUserPromptArgs,
  AiVaultFirstUserPromptResult,
  AiVaultListArgs,
  AiVaultListResult,
  AiVaultSubagentListArgs,
  AiVaultSubagentListResult
} from '../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  AiVaultSessionTitlesArgs,
  AiVaultSessionTitlesResult
} from '../../../shared/ai-vault/contracts/ai-vault-session-title'
import type {
  AiVaultPrepareSessionResumeRequest,
  AiVaultPrepareSessionResumeResult
} from '../../../shared/ai-vault/resume/ai-vault-resume-preparation'
import type {
  ExecutionHostId,
  ExecutionHostScope
} from '../../../shared/execution-host/execution-host'
import type {
  AiVaultScanPartialSessionsUpdate,
  AiVaultScanProgress,
  AiVaultScanProgressUpdate
} from '../../../shared/ai-vault/scanning/ai-vault-scan-progress'

export type AiVaultApi = {
  /** Omitted host means this host; `all` is merged by this desktop across every enumerated host. */
  searchSessions: (
    request: AiVaultSearchRequest,
    executionHostScope?: ExecutionHostScope
  ) => Promise<AiVaultSearchResponse>
  /** Status describes one index, so it never accepts the `all` scope. */
  searchStatus: (executionHostScope?: ExecutionHostId) => Promise<AiVaultSearchStatus>
  /** Paired servers only; SSH rejects as unsupported, older servers as host-too-old. */
  setSearchEnabled: (
    executionHostId: ExecutionHostId,
    enabled: boolean
  ) => Promise<AiVaultSearchStatus>
  /** Rebuilds the local index after deletion. */
  clearSearchIndex: () => Promise<void>
  listSessions: (args?: AiVaultListArgs) => Promise<AiVaultListResult>
  resolveSessionTitles: (args: AiVaultSessionTitlesArgs) => Promise<AiVaultSessionTitlesResult>
  /** Permanent coordinator→worker conversation records, local machine only. */
  listSessionRelations: () => Promise<SessionRelationsResult>
  /** Marks a finished dispatch completed on the Orchestration Board (or removes the mark); board display only. */
  setSessionRelationManualState: (
    args: SessionRelationManualStateArgs
  ) => Promise<SessionRelationManualStateResult>
  /** Records the user's acceptance of a finished dispatch that waited on review or a reply (or removes it). */
  acceptSessionRelationDispatch: (
    args: SessionRelationAcceptArgs
  ) => Promise<SessionRelationAcceptResult>
  /** One chat's waiting list and the state of its delivery rows; local machine only. */
  readChatReviews: (args: ChatReviewsArgs) => Promise<ChatReviews>
  /** Fires when a delivery ends, is followed up, recorded or undone; read again. */
  onChatReviewsChanged: (callback: () => void) => () => void
  /** Dismisses a session's hook block on the Orchestration Board (board store only); a new block shows again. */
  clearSessionHookBlock: (sessionId: string) => Promise<SessionHookBlockClearResult>
  /** Fires when a session's hook block appears, merges or is dismissed; re-read the relations. */
  onSessionHookBlocksChanged: (callback: () => void) => () => void
  /** Reviewer bots' checklists with the Orchestration Board's own records about their entries; read only. */
  listReviewChecklists: () => Promise<ReviewChecklistsResult>
  /** Sends checklist entries to a bot or a new agent and records where they went (board store only). */
  dispatchReviewEntries: (args: ReviewDispatchArgs) => Promise<ReviewDispatchOutcome>
  /** The board's ledger of review dispatches it sent, oldest first, with which ones a hook blocked. */
  listBoardDispatches: () => Promise<BoardDispatchRecord[]>
  /** Sends a blocked dispatch to its original target again with the owner's subject and text. */
  resendBoardDispatch: (args: BoardDispatchResendArgs) => Promise<BoardDispatchResendOutcome>
  /** Closes a blocked dispatch's banner without sending it again. */
  dismissBoardDispatchBlock: (id: string) => Promise<BoardDispatchDismissResult>
  /** Fires when a dispatch the board sent was blocked by a hook on arrival. */
  onBoardDispatchBlocked: (callback: (event: BoardDispatchBlockedEvent) => void) => () => void
  /** Sets or clears the owner's "won't fix" on checklist entries (board store only). */
  markReviewEntries: (args: ReviewMarkArgs) => Promise<ReviewMarkOutcome>
  cancelListSessions: (args: { requestToken: string }) => Promise<void>
  prepareSessionResume: (
    args: AiVaultPrepareSessionResumeRequest
  ) => Promise<AiVaultPrepareSessionResumeResult>
  /** Saves a database-backed session's full conversation on its own host for a hand-off. */
  prepareSessionHandoff: (args: AiVaultSessionHandoffArgs) => Promise<AiVaultSessionHandoffResult>
  listSubagentSessions: (args: AiVaultSubagentListArgs) => Promise<AiVaultSubagentListResult>
  getFirstUserPrompt: (args: AiVaultFirstUserPromptArgs) => Promise<AiVaultFirstUserPromptResult>
  /** Moves a deletable session's transcript to the OS trash; local sessions only. */
  deleteSession: (args: AiVaultDeleteSessionArgs) => Promise<AiVaultDeleteSessionResult>
  /** Fires when any app window regains OS focus. */
  onWindowFocused: (callback: () => void) => () => void
  /** The local scan entry for a request key, if it is still retained. */
  getScanProgress: (scanKey: string) => Promise<AiVaultScanProgress | null>
  onScanProgress: (callback: (update: AiVaultScanProgressUpdate) => void) => () => void
  onScanPartialSessions?: (
    callback: (update: AiVaultScanPartialSessionsUpdate) => void
  ) => () => void
}
