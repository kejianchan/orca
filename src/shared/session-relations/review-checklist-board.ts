// What the Orchestration Board keeps about review checklist entries, and what its IPC carries. The checklist files
// are the reviewer's and are never written: dispatches and the owner's "won't fix" marks live in the board's own file.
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
  /** The checklist file it was dispatched from, in `~` form. */
  checklist: string
}

/** One entry's board-side record, keyed by its id (`R-0001`) or `fp:<fingerprint>`. */
export type ReviewEntryBoardRecord = {
  fingerprint: string
  dispatches: ReviewDispatchRecord[]
  /** The owner's "won't fix" on the board; the reviewer's `[~]` in the file means the same and wins nothing over it. */
  wontfix: { at: number } | null
}

/** By workspace id (relation-record form: `repoId::path` or `folder:<id>`), then entry key. */
export type ReviewBoardState = Record<string, Record<string, ReviewEntryBoardRecord>>

/** A bot item that links a checklist and names entry ids in its comments. */
export type ReviewItemProgress = {
  id: string
  itemNumber: number
  itemTitle: string
  /** The item's status: done counts as handled until the reviewer's re-review. */
  itemStatus: string
}

export type ReviewChecklistFile = {
  /** Absolute path, used to read and open it. */
  path: string
  /** The same path with the home directory as `~`, for messages and display. */
  displayPath: string
  /** The reviewer bot's home folder name (`bot-3`). */
  reviewer: string
  modifiedAt: number
  checklist: ReviewChecklist
  /** Ids the items linking this file name, newest mention per id. */
  progress: ReviewItemProgress[]
}

export type ReviewChecklistsResult = {
  files: ReviewChecklistFile[]
  state: ReviewBoardState
}

export type ReviewEntryRef = { key: string; fingerprint: string }

export type ReviewMarkArgs = {
  workspaceId: string
  entries: ReviewEntryRef[]
  wontfix: boolean
}

export type ReviewDispatchMessage = {
  subject: string
  body: string
  entries: ReviewEntryRef[]
}

export type ReviewDispatchArgs = {
  workspaceId: string
  checklistPath: string
  target: ReviewDispatchTarget
  messages: ReviewDispatchMessage[]
}

export type ReviewDispatchOutcome =
  | { ok: true; sent: number; sessionIds: string[] }
  | { ok: false; sent: number; reason: string }

export type ReviewMarkOutcome = { ok: true } | { ok: false; reason: string }
