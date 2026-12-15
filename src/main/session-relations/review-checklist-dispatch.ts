// The board's writes about review checklist entries: sending entries to a bot or a new agent and recording where
// they went, and the owner's "won't fix". The checklist file itself is never written.
import type {
  ReviewDispatchArgs,
  ReviewDispatchMessage,
  ReviewDispatchOutcome,
  ReviewDispatchTarget,
  ReviewEntryRef,
  ReviewMarkArgs,
  ReviewMarkOutcome
} from '../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'
import type { ReviewChecklistRuntime } from './review-checklist-runtime'
import type { ReviewChecklistStore } from './review-checklist-store'
import { tildePath } from './review-checklist-scan'

const MAX_MESSAGES = 200
const MAX_SUBJECT = 500
const MAX_BODY = 200_000
const MAX_TEXT = 4096

function isText(value: unknown, max: number = MAX_TEXT): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

function parseRefs(raw: unknown): ReviewEntryRef[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 1000) {
    return null
  }
  const refs: ReviewEntryRef[] = []
  for (const entry of raw) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !isText((entry as ReviewEntryRef).key) ||
      !isText((entry as ReviewEntryRef).fingerprint)
    ) {
      return null
    }
    refs.push({
      key: (entry as ReviewEntryRef).key,
      fingerprint: (entry as ReviewEntryRef).fingerprint
    })
  }
  return refs
}

function parseTarget(raw: unknown): ReviewDispatchTarget | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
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
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
  const workspaceId = isText(value.workspaceId)
    ? normalizeSessionRelationWorkspaceId(value.workspaceId)
    : null
  const target = parseTarget(value.target)
  if (!workspaceId || !target || !isText(value.checklistPath) || !Array.isArray(value.messages)) {
    return null
  }
  if (value.messages.length === 0 || value.messages.length > MAX_MESSAGES) {
    return null
  }
  const messages: ReviewDispatchMessage[] = []
  for (const message of value.messages) {
    const entry = message as Record<string, unknown>
    const entries = parseRefs(entry?.entries)
    if (!entries || !isText(entry.subject, MAX_SUBJECT) || !isText(entry.body, MAX_BODY)) {
      return null
    }
    messages.push({ subject: entry.subject, body: entry.body, entries })
  }
  return { workspaceId, checklistPath: value.checklistPath, target, messages }
}

export function parseReviewMarkArgs(raw: unknown): ReviewMarkArgs | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const value = raw as Record<string, unknown>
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
  store: ReviewChecklistStore,
  raw: unknown,
  now: () => number = Date.now
): Promise<ReviewDispatchOutcome> {
  const args = parseReviewDispatchArgs(raw)
  if (!args) {
    return { ok: false, sent: 0, reason: 'invalid_arguments' }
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
    await store.recordDispatch(args.workspaceId, message.entries, {
      at: now(),
      target,
      sessionId,
      checklist: tildePath(args.checklistPath)
    })
  }
  return { ok: true, sent, sessionIds }
}

export async function markReviewEntries(
  store: ReviewChecklistStore,
  raw: unknown,
  now: number = Date.now()
): Promise<ReviewMarkOutcome> {
  const args = parseReviewMarkArgs(raw)
  if (!args) {
    return { ok: false, reason: 'invalid_arguments' }
  }
  return (await store.setWontfix(args.workspaceId, args.entries, args.wontfix, now))
    ? { ok: true }
    : { ok: false, reason: 'unknown_workspace' }
}
