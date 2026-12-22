// The board's older JSON records of review checklist dispatches and "won't fix" marks, read once to move them into
// review-checklists.sqlite (`ReviewChecklistDb.migrateLegacyBoardState`).
import type {
  ReviewBoardState,
  ReviewDispatchRecord,
  ReviewDispatchTarget,
  ReviewEntryBoardRecord
} from '../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'

export const REVIEW_CHECKLIST_STATE_FILE = 'orchestration-board-review-checklists.json'

export function parseTarget(raw: unknown): ReviewDispatchTarget | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  if (value.kind === 'bot' && typeof value.botId === 'string') {
    return {
      kind: 'bot',
      botId: value.botId,
      botName: typeof value.botName === 'string' ? value.botName : value.botId,
      chat: value.chat === 'home' ? 'home' : 'new'
    }
  }
  if (
    value.kind === 'worker' &&
    typeof value.agent === 'string' &&
    typeof value.workspaceId === 'string'
  ) {
    return { kind: 'worker', agent: value.agent, workspaceId: value.workspaceId }
  }
  return null
}

function parseDispatch(raw: unknown): ReviewDispatchRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  const target = parseTarget(value.target)
  if (!target || typeof value.at !== 'number' || !Number.isFinite(value.at)) {
    return null
  }
  return {
    at: value.at,
    target,
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : null,
    checklist: typeof value.checklist === 'string' ? value.checklist : ''
  }
}

function parseEntry(raw: unknown): ReviewEntryBoardRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  if (typeof value.fingerprint !== 'string') {
    return null
  }
  const dispatches = Array.isArray(value.dispatches)
    ? value.dispatches.flatMap((dispatch) => parseDispatch(dispatch) ?? [])
    : []
  const wontfixAt =
    typeof value.wontfix === 'object' && value.wontfix !== null && 'at' in value.wontfix
      ? value.wontfix.at
      : null
  const wontfix = typeof wontfixAt === 'number' ? { at: wontfixAt } : null
  return { fingerprint: value.fingerprint, dispatches, wontfix }
}

/** The file's records; null when it is not a review state file at all. Broken entries are dropped. */
export function parseReviewBoardState(text: string): ReviewBoardState | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const workspaces =
    typeof parsed === 'object' && parsed !== null && 'workspaces' in parsed
      ? parsed.workspaces
      : null
  if (typeof workspaces !== 'object' || workspaces === null || Array.isArray(workspaces)) {
    return null
  }
  const state: ReviewBoardState = {}
  for (const [rawId, rawEntries] of Object.entries(workspaces)) {
    const id = normalizeSessionRelationWorkspaceId(rawId)
    if (!id || typeof rawEntries !== 'object' || rawEntries === null) {
      continue
    }
    const entries: Record<string, ReviewEntryBoardRecord> = {}
    for (const [key, rawEntry] of Object.entries(rawEntries)) {
      const entry = parseEntry(rawEntry)
      if (entry) {
        entries[key] = entry
      }
    }
    state[id] = entries
  }
  return state
}
