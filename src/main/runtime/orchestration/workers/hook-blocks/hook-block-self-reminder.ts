import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../../../../shared/agent-session/identity/orca-session-address'
import { HOOK_BLOCK_REMINDER_SENDER } from '../../../../../shared/orchestration/mailbox/hook-block-reminder-sender'
import { canonicalOrcaSessionId } from '../../addressing/session-lineage/canonical-orca-session-id'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { shortHash } from '../../db/messages/short-hash'
import { chatWorkerDispatches } from '../turn-stops/chat-worker-error-escalation'
import { HOOK_BLOCKED_PAYLOAD_KIND } from './hook-block-notice'

export type HookBlockReminderTarget = { to: string; messageId: string }

/** Only a plain token is quoted: the reminder never carries a path or free text from the blocked input. */
const PLAIN_TASK_ID = /^[\w.-]{1,64}$/

/**
 * Tells the blocked session itself, in a few path-free words, that a background task's completion notice never
 * reached it. Once per session and task (the block's row when it names no task), also across restarts. Carries the
 * hookBlocked mark, so a block of the reminder itself is suppressed instead of escalated or reminded again.
 */
export function remindBlockedSession(
  db: OrchestrationDb,
  facts: { sessionId: string; taskId?: string; itemId: string },
  notify: (handle: string, messageType: string) => void
): HookBlockReminderTarget | null {
  const { sessionId, taskId, itemId } = facts
  const id = `msg_hookblock_remind_${shortHash([sessionId, taskId ?? itemId])}`
  if (db.inbox.getMessageById(id)) {
    return null
  }
  const [owner] = chatWorkerDispatches(sessionId, db)
  const to = owner
    ? `dispatch:${owner.dispatch.id}`
    : isOrcaSessionId(sessionId)
      ? formatOrcaSessionAddress(canonicalOrcaSessionId(sessionId))
      : null
  if (!to) {
    return null
  }
  const what =
    taskId && PLAIN_TASK_ID.test(taskId)
      ? `background task or subagent ${taskId}`
      : 'background task or subagent'
  const sent = db.messages.insertMessage({
    id,
    from: HOOK_BLOCK_REMINDER_SENDER,
    to,
    subject: 'Your task completion notice was blocked',
    body: `Orca: the completion notice of your ${what} was blocked by a hook. Use TaskOutput or read that task's output to confirm the result, then continue. This is not coordinator mail; don't reply to it.`,
    payload: JSON.stringify({ kind: HOOK_BLOCKED_PAYLOAD_KIND, sessionId }),
    ...(owner ? { runId: owner.dispatch.run_id } : {})
  })
  notify(sent.to_handle, sent.type)
  return { to: sent.to_handle, messageId: sent.id }
}
