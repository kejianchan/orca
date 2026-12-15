// The board's writes about review checklist entries: sending entries to a bot or a new agent and recording where
// they went, and the owner's "won't fix". A revision's own entries are never written here.
import type {
  ReviewDispatchArgs,
  ReviewDispatchMessage,
  ReviewDispatchOutcome,
  ReviewDispatchSegment,
  ReviewDispatchTarget,
  ReviewEntryRef,
  ReviewMarkArgs,
  ReviewMarkOutcome
} from '../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'
import type { ReviewChecklistRuntime } from './review-checklist-runtime'
import type { ReviewChecklistDb } from './review-checklist-db'

const MAX_MESSAGES = 200
const MAX_SUBJECT = 500
const MAX_BODY = 200_000
const MAX_TEXT = 4096

function isText(value: unknown, max: number = MAX_TEXT): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseRefs(raw: unknown): ReviewEntryRef[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) {
    return null
  }
  const refs: ReviewEntryRef[] = []
  for (const entry of raw) {
    if (!isRecord(entry) || !isText(entry.key) || !isText(entry.fingerprint)) {
      return null
    }
    refs.push({ key: entry.key, fingerprint: entry.fingerprint })
  }
  return refs
}

function parseSegments(raw: unknown): ReviewDispatchSegment[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) {
    return null
  }
  const segments: ReviewDispatchSegment[] = []
  for (const item of raw) {
    const value = isRecord(item) ? item : {}
    const workspaceId = isText(value.workspaceId)
      ? normalizeSessionRelationWorkspaceId(value.workspaceId)
      : null
    const entries = parseRefs(value.entries)
    if (!workspaceId || !isText(value.checklistId) || !entries) {
      return null
    }
    segments.push({ workspaceId, checklistId: value.checklistId, entries })
  }
  return segments
}

function parseTarget(raw: unknown): ReviewDispatchTarget | null {
  if (!isRecord(raw)) {
    return null
  }
  const value = raw
  if (value.kind === 'bot' && isText(value.botId) && isText(value.botName)) {
    return {
      kind: 'bot',
      botId: value.botId,
      botName: value.botName,
      chat: value.chat === 'home' ? 'home' : 'new'
    }
  }
  if (value.kind === 'worker' && isText(value.agent, 64) && isText(value.workspaceId)) {
    const workspaceId = normalizeSessionRelationWorkspaceId(value.workspaceId)
    return workspaceId && /^[\w.-]+$/.test(value.agent)
      ? { kind: 'worker', agent: value.agent, workspaceId }
      : null
  }
  return null
}

export function parseReviewDispatchArgs(raw: unknown): ReviewDispatchArgs | null {
  if (!isRecord(raw)) {
    return null
  }
  const value = raw
  const workspaceId = isText(value.workspaceId)
    ? normalizeSessionRelationWorkspaceId(value.workspaceId)
    : null
  const target = parseTarget(value.target)
  if (!workspaceId || !target || !isText(value.checklistId) || !Array.isArray(value.messages)) {
    return null
  }
  if (value.messages.length === 0 || value.messages.length > MAX_MESSAGES) {
    return null
  }
  const messages: ReviewDispatchMessage[] = []
  for (const message of value.messages) {
    const entry: Record<string, unknown> = isRecord(message) ? message : {}
    const targets = entry.targets === undefined ? undefined : parseSegments(entry.targets)
    const entries = targets ? targets.flatMap((t) => t.entries) : parseRefs(entry.entries)
    if (
      targets === null ||
      !entries ||
      !isText(entry.subject, MAX_SUBJECT) ||
      !isText(entry.body, MAX_BODY)
    ) {
      return null
    }
    messages.push({
      subject: entry.subject,
      body: entry.body,
      entries,
      ...(targets ? { targets } : {})
    })
  }
  // A worker starts in one workspace, so a message merging others' entries cannot go to it.
  if (
    target.kind === 'worker' &&
    messages.some((m) => m.targets?.some((t) => t.workspaceId !== target.workspaceId))
  ) {
    return null
  }
  return { workspaceId, checklistId: value.checklistId, target, messages }
}

export function parseReviewMarkArgs(raw: unknown): ReviewMarkArgs | null {
  if (!isRecord(raw)) {
    return null
  }
  const value = raw
  const workspaceId = isText(value.workspaceId)
    ? normalizeSessionRelationWorkspaceId(value.workspaceId)
    : null
  const entries = parseRefs(value.entries)
  if (!workspaceId || !entries || typeof value.wontfix !== 'boolean') {
    return null
  }
  return { workspaceId, entries, wontfix: value.wontfix }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends each message in turn and records its entries as dispatched once it went out. Stops at the first failure:
 * what was sent stays recorded, and the outcome says how many went.
 */
export async function dispatchReviewEntries(
  runtime: ReviewChecklistRuntime | null,
  db: ReviewChecklistDb,
  raw: unknown,
  now: () => number = Date.now
): Promise<ReviewDispatchOutcome> {
  const args = parseReviewDispatchArgs(raw)
  if (!args) {
    return { ok: false, sent: 0, reason: 'invalid_arguments' }
  }
  const segmentsOf = (message: ReviewDispatchMessage): ReviewDispatchSegment[] =>
    message.targets ?? [
      { workspaceId: args.workspaceId, checklistId: args.checklistId, entries: message.entries }
    ]
  // Checked before anything goes out, so a bad segment never leaves a half-sent batch.
  const known = args.messages.every((message) =>
    segmentsOf(message).every(
      (segment) => db.revisionById(segment.checklistId)?.workspaceKey === segment.workspaceId
    )
  )
  if (!known) {
    return { ok: false, sent: 0, reason: 'unknown_checklist' }
  }
  if (!runtime) {
    return { ok: false, sent: 0, reason: 'runtime_unavailable' }
  }
  const { target } = args
  const sessionIds: string[] = []
  let sent = 0
  for (const message of args.messages) {
    let sessionId: string | null
    try {
      const text = `${message.subject}\n\n${message.body}`
      ;({ sessionId } =
        target.kind === 'bot'
          ? await runtime.deliverToBot({
              botId: target.botId,
              chat: target.chat,
              subject: message.subject,
              text
            })
          : await runtime.launchWorker({
              workspaceId: target.workspaceId,
              agent: target.agent,
              text
            }))
    } catch (error) {
      console.warn('[orchestration-board] review dispatch failed:', error)
      return { ok: false, sent, reason: errorText(error) }
    }
    sent += 1
    if (sessionId) {
      sessionIds.push(sessionId)
    }
    for (const segment of segmentsOf(message)) {
      db.recordDispatch(segment.workspaceId, segment.entries, {
        at: now(),
        target,
        sessionId,
        checklist: segment.checklistId
      })
    }
  }
  return { ok: true, sent, sessionIds }
}

export function markReviewEntries(
  db: ReviewChecklistDb,
  raw: unknown,
  now: number = Date.now()
): ReviewMarkOutcome {
  const args = parseReviewMarkArgs(raw)
  if (!args) {
    return { ok: false, reason: 'invalid_arguments' }
  }
  db.setWontfix(args.workspaceId, args.entries, args.wontfix, now)
  return { ok: true }
}
