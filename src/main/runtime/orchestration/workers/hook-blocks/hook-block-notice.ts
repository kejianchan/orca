import type {
  SessionHookBlockInputKind,
  SessionHookBlockSource
} from '../../../../../shared/session-relations/session-hook-block'

export const HOOK_BLOCKED_PAYLOAD_KIND = 'hookBlocked'
export const HOOK_BLOCK_NOTICE_REASON_LIMIT = 500

export type HookBlockNoticeFacts = {
  sessionName: string | null
  /** Bare Orca session id. */
  sessionId: string
  inputKind: SessionHookBlockInputKind
  source?: SessionHookBlockSource
  reason: string
}

/** A notice this feature wrote: the mark a blocked notice is recognised by, so it is never escalated again. */
export function isHookBlockedNoticePayload(payload: string | null | undefined): boolean {
  if (!payload) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(payload)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'kind' in parsed &&
      parsed.kind === HOOK_BLOCKED_PAYLOAD_KIND
    )
  } catch {
    return false
  }
}

function describeInput({ inputKind, source }: HookBlockNoticeFacts): string {
  const list = (values: readonly string[] | undefined) => values?.join(', ')
  switch (inputKind) {
    case 'task':
      return `its task brief (dispatch ${source?.dispatchId ?? 'unknown'}${source?.taskId ? `, task ${source.taskId}` : ''})`
    case 'mail':
      return `orchestration message(s) ${list(source?.messageIds) ?? 'unknown'}${source?.from?.length ? ` from ${list(source.from)}` : ''}${source?.dispatchId ? ` (dispatch ${source.dispatchId})` : ''}`
    case 'task-notification':
      return `a background task or subagent completion notice${source?.taskId ? ` (task ${source.taskId})` : ''}`
    case 'board-dispatch':
      return `a review checklist dispatch from the board${source?.boardDispatchId ? ` (${source.boardDispatchId})` : ''}`
    case 'unknown':
      return `an input of unknown origin${source?.from?.length ? ` from ${list(source.from)}` : ''}`
  }
}

export function describeHookBlockNotice(facts: HookBlockNoticeFacts): {
  subject: string
  body: string
} {
  const name = facts.sessionName ? `"${facts.sessionName}" ` : ''
  const reason = facts.reason.slice(0, HOOK_BLOCK_NOTICE_REASON_LIMIT)
  return {
    subject: `Input blocked by hook: ${facts.sessionName ?? facts.sessionId}`,
    body: [
      `A hook refused an input meant for session ${name}(orca_session_id:${facts.sessionId}), so the session never saw it.`,
      `Blocked input: ${describeInput(facts)}.`,
      `Hook reason: ${reason || '(none given)'}`,
      '',
      'What to do: reply to this message with the same content rewritten so it no longer trips the hook, leaving out whatever the reason names. If the blocked input was a task brief, send the rewritten brief as a new message to the session. If you cannot work around it, tell your owner.',
      'The blocked text is not quoted here on purpose.'
    ].join('\n')
  }
}
