// What Orca keeps about review checklists (review-checklists.sqlite) as the Orchestration Board and the
// `orca review-checklist` CLI read it: each review is a revision of its workspace's checklist; dispatches, the
// owner's "won't fix" and the progress developers report are kept per entry id.
import type { ReviewChecklist } from './review-checklist'

/** Where one dispatch of entries went. */
export type ReviewDispatchTarget =
  | { kind: 'bot'; botId: string; botName: string; chat: 'new' | 'home' }
  | { kind: 'worker'; agent: string; workspaceId: string }

export type ReviewDispatchRecord = {
  at: number
  target: ReviewDispatchTarget
  /** The chat the bot or agent took it in, when known. */
  sessionId: string | null
  /** The revision id it was dispatched from (`rc_…`), or the file path an older record names. */
  checklist: string
  /** The board dispatch ledger entry (`bd_…`) it was sent as, when it has one. */
  deliveryId?: string
}

/** One entry's board-side record, keyed by its id (`R-0001`) or `fp:<fingerprint>`. */
export type ReviewEntryBoardRecord = {
  fingerprint: string
  dispatches: ReviewDispatchRecord[]
  /** The owner's "won't fix" on the board; it can be undone there. */
  wontfix: { at: number } | null
}

/** By workspace id (relation-record form: `repoId::path` or `folder:<id>`), then entry key. */
export type ReviewBoardState = Record<string, Record<string, ReviewEntryBoardRecord>>

export type ReviewProgressState = 'working' | 'done'

/** What a developer reported on an entry: `orca review-checklist progress`, or an item linking an older file. */
export type ReviewItemProgress = {
  id: string
  state: ReviewProgressState
  at: number
  source: 'cli' | 'item'
  /** The reporting bot's name, else null (a terminal session). */
  by: string | null
  itemNumber: number | null
  itemTitle: string | null
  note: string | null
}

/** Who submitted a revision: a bot's chat, or only a session (a terminal agent). */
export type ReviewChecklistReviewer = {
  botId: string | null
  botName: string | null
  sessionId: string | null
}

/** What a revision changed against the workspace's previous one. */
export type ReviewRevisionDelta = {
  /** Ids that appear in this revision and not in the previous one. */
  added: string[]
  /** Ids that were not fixed before and are now. */
  fixed: string[]
}

/** One revision of a workspace's checklist. */
export type ReviewChecklistFile = {
  /** `rc_<uuid>`. */
  id: string
  /** Relation-record form. */
  workspaceKey: string
  revision: number
  createdAt: number
  reviewer: ReviewChecklistReviewer
  source: 'cli' | 'import'
  /** The Markdown file an imported revision came from, in `~` form. */
  sourcePath: string | null
  checklist: ReviewChecklist
  /** Against the previous revision; null for the first. Always set by the main process. */
  delta?: ReviewRevisionDelta | null
  /** Ids of entries carried over from the previous revision without being reported again. */
  carried: string[]
  /** Progress reported on its entries, newest per id. */
  progress: ReviewItemProgress[]
}

/** A checklist file under a bot's home that was never imported. */
export type ReviewUnimportedFile = { path: string; displayPath: string }

export type ReviewChecklistsResult = {
  files: ReviewChecklistFile[]
  state: ReviewBoardState
  unimported?: ReviewUnimportedFile[]
  /** The home directory of the machine Orca runs on; write it as `~` in anything sent to an agent. */
  homeDir?: string
}

export type ReviewEntryRef = { key: string; fingerprint: string }

export type ReviewMarkArgs = {
  workspaceId: string
  entries: ReviewEntryRef[]
  wontfix: boolean
}

/** The part of a merged message that belongs to one workspace. */
export type ReviewDispatchSegment = {
  workspaceId: string
  checklistId: string
  entries: ReviewEntryRef[]
}

export type ReviewDispatchMessage = {
  subject: string
  body: string
  /** Without `targets`: the entries of the args' workspace and revision. With them: all the segments' entries. */
  entries: ReviewEntryRef[]
  /** A message merging several workspaces' entries records each segment against its own workspace. */
  targets?: ReviewDispatchSegment[]
}

export type ReviewDispatchArgs = {
  /** The workspace of messages that carry no `targets`. */
  workspaceId: string
  /** The revision id the entries of messages without `targets` come from. */
  checklistId: string
  target: ReviewDispatchTarget
  messages: ReviewDispatchMessage[]
}

export type ReviewDispatchOutcome =
  | { ok: true; sent: number; sessionIds: string[] }
  | { ok: false; sent: number; reason: string }

export type ReviewMarkOutcome = { ok: true } | { ok: false; reason: string }
