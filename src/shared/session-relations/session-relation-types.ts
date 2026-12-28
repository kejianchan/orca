import type { BoardWorkspaceStatusId, BoardWorkspaceStatusMap } from './board-workspace-status'
import type { SessionHookBlock, SessionHookBlockEntry } from './session-hook-block'
import type {
  SessionRelationBoardFacts,
  SessionRelationCoordinator
} from './session-relation-board-facts'

/** One agent conversation as Agent Session History names it. */
export type SessionRelationEnd = {
  agent: string
  /** The provider's own session id, the value `AiVaultSession.sessionId` shows. */
  sessionId: string
}

export type SessionRelationSettledStatus = 'completed' | 'failed' | 'circuit_broken'

/**
 * What a worker that finished its turn still waits on, as its worker_done declared with `--awaiting`:
 * `review` = the user must accept the result, `reply` = the user must answer before work goes on.
 */
export type SessionRelationAwaiting = 'review' | 'reply'

export function isSessionRelationAwaiting(value: unknown): value is SessionRelationAwaiting {
  return value === 'review' || value === 'reply'
}

/** How the dispatch ended; written once its row is about to be retired, so it outlives the row. */
export type SessionRelationFinalState = {
  status: SessionRelationSettledStatus
  failureReason?: string
  endedAt: number
  /** Only on a completed dispatch whose report declared it still waits on the user. */
  awaiting?: SessionRelationAwaiting
  /** The dispatch's title and report file, kept for the waiting list; absent on older records. */
  title?: string
  reportPath?: string
}

/** A helper's open decision under a dispatch, as the board lists it. */
export type SessionRelationHelperDecision = {
  dispatchId: string
  title: string
  body: string
  at: number
}

/** What the board showed for the dispatch before it was marked; `archived` = neither live nor final state was known. */
export type SessionRelationManualPrevious = {
  status: SessionRelationSettledStatus | 'archived'
  failureReason?: string
  awaiting?: SessionRelationAwaiting
}

/** A dispatch a person marked as completed on the board; the orchestration runtime is not told and keeps its own state. */
export type SessionRelationManualState = {
  status: 'completed'
  markedAt: number
  source: 'board'
  previous: SessionRelationManualPrevious
}

/** `accepted` closes a dispatch that waited on review, `answered` one that waited on a reply. */
export type SessionRelationAcceptanceKind = 'accepted' | 'answered'

export function acceptanceKindFor(
  awaiting: SessionRelationAwaiting
): SessionRelationAcceptanceKind {
  return awaiting === 'review' ? 'accepted' : 'answered'
}

/**
 * The user's formal acceptance of a finished dispatch that waited on them, recorded with `orchestration accept` or the
 * board's Accept button. The orchestration database holds it while the dispatch row exists; this copy outlives the row.
 */
export type SessionRelationAcceptance = {
  kind: SessionRelationAcceptanceKind
  /** What the dispatch waited on when it was accepted. */
  awaiting: SessionRelationAwaiting
  at: number
  /** Who recorded it: `board`, `bot:<name>`, or the calling agent's address. */
  by: string
  note?: string
  source: 'cli' | 'board'
}

/**
 * One dispatch from a coordinator conversation to a worker conversation; kept for good, unlike the dispatch row.
 * The same pair has one record per dispatch, so follow-ups to the same worker are each kept.
 */
export type SessionRelation = {
  parent: SessionRelationEnd
  child: SessionRelationEnd
  dispatchId: string
  recordedAt: number
  /**
   * The Orca chat that sent the dispatch; its provider conversation (`parent`) changes on /clear while this does not.
   * Absent for a terminal coordinator, and on records written before it was kept until a backfill fills it.
   */
  parentOrcaSessionId?: string
  /** That chat's workspace when recorded, so a bot's chat keeps its bot after /clear moves the chat on. */
  parentWorkspaceId?: string
  /**
   * The workspace the worker ran in when recorded, as a bare workspace id (`repoId::path` for a git worktree,
   * `folder:<id>` for a folder workspace). Absent on records written before it was kept, until a backfill fills it,
   * and when nothing placed the worker.
   */
  childWorkspaceId?: string
  /** Reserved for the execution host that ran the worker; not written yet, so the worker's host is this one. */
  childHostId?: string
  /** Absent on records written before final states were kept, and while the dispatch is unfinished. */
  finalState?: SessionRelationFinalState
  /** A person's override from the Orchestration Board; it changes only what the board shows, never the dispatch. */
  manualState?: SessionRelationManualState
  /** The user's formal acceptance of a dispatch that waited on review or a reply. */
  acceptance?: SessionRelationAcceptance
  /**
   * The follow-up dispatch that took this dispatch's work over. Kept here so the board still reads the dispatch as
   * handed on after its row is retired; absent while no follow-up has been dispatched.
   */
  followUpDispatchId?: string
  /** Every follow-up failed or stopped; kept for follow-ups that have no record of their own to say so. */
  followUpFailed?: true
  /** What the follow-up said about this delivery when it was not accepted; an acceptance outranks it. */
  reviewDecision?: 'changes' | 'undecided'
  /** A follow-up exists but did not take this delivery over: it still waits on the owner. Computed on read. */
  stillWaiting?: true
  /** Open decisions of the helpers under this dispatch; only unanswered ones are sent to a reader. */
  helperDecisions?: SessionRelationHelperDecision[]
}

export type SessionRelationLiveStatus = 'pending' | 'dispatched' | SessionRelationSettledStatus

/** The dispatch row as it stands now; only present while the row has not been retired. */
export type SessionRelationLiveState = {
  status: SessionRelationLiveStatus
  failureReason?: string
  endedAt?: number
  /** Body of the oldest question the worker asked that nobody has answered yet. */
  pendingQuestion?: string
  /** That question's message id, which `orchestration reply --id` answers. */
  pendingQuestionId?: string
  /** The main session that started the dispatch; a reply from the board goes to it. */
  coordinator?: SessionRelationCoordinator
  /** Only on a completed dispatch whose report declared it still waits on the user. */
  awaiting?: SessionRelationAwaiting
  /**
   * The follow-up dispatch that continues this one; the board then reads this dispatch as handed on rather than as
   * waiting for the user. Absent while no follow-up has been dispatched.
   */
  followUpDispatchId?: string
}

export type SessionRelationView = SessionRelation & {
  live?: SessionRelationLiveState
  /** A hook blocked an input of this dispatch's worker session and nobody has dismissed it. */
  hookBlock?: SessionHookBlock
  /** What to call a worker chat named by the automatic follow-up title. Computed on read. */
  autoFollowUpTitle?: string
} & SessionRelationBoardFacts

export type SessionRelationsResult = {
  relations: SessionRelationView[]
  /** The board's own workspace statuses; absent from hosts that predate them. */
  workspaceStatuses?: BoardWorkspaceStatusMap
  /** Every session with an undismissed hook block, including ones no dispatch row carries (a coordinator's own). */
  sessionHookBlocks?: SessionHookBlockEntry[]
}

/**
 * The board's manual writes share one channel: marking a dispatch completed, or picking a workspace's board status
 * (`workspaceId` + `boardStatus`), which never touches Orca's own workspace status.
 */
export type SessionRelationManualStateArgs =
  | { dispatchId: string; completed: boolean }
  | { workspaceId: string; boardStatus: BoardWorkspaceStatusId }

/**
 * Why a dispatch cannot be marked completed: it can still change, it is completed already, or (`awaiting`) it finished
 * waiting on the user, which only a formal acceptance closes.
 */
export type SessionRelationManualBlock =
  | 'pending'
  | 'running'
  | 'question'
  | 'completed'
  | 'awaiting'
  | 'unknown'

export type SessionRelationManualStateResult =
  | { ok: true }
  | { ok: false; reason: SessionRelationManualBlock }

export type SessionRelationAcceptArgs = {
  dispatchId: string
  accepted: boolean
  note?: string
  /** The chat whose button was clicked; absent from the board. */
  chatSessionId?: string
}

/**
 * Why a dispatch cannot be accepted: it is still open, it ended without waiting on the user (`not_awaiting`), it
 * failed or stopped, it runs on a paired server (`remote`), or no record of it exists.
 */
export type SessionRelationAcceptBlock =
  | 'pending'
  | 'running'
  | 'question'
  | 'not_awaiting'
  | 'failed'
  | 'remote'
  | 'unknown'

export type SessionRelationAcceptResult =
  | {
      ok: true
      dispatchId: string
      /** Present after an accept; absent after an undo. */
      acceptance?: SessionRelationAcceptance
      /** True when nothing changed: accepted already, or nothing to undo. */
      duplicate: boolean
    }
  | { ok: false; reason: SessionRelationAcceptBlock }
