import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalHookBlock } from '../../../../../shared/agent-session/journal/agent-session-hook-block'
import type { AgentMessageSender } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import type {
  SessionHookBlockInputKind,
  SessionHookBlockSource
} from '../../../../../shared/session-relations/session-hook-block'

export type BlockedInput =
  /** Typed by a person at the composer: they saw the refusal, so nothing is escalated. */
  { kind: 'person' } | { kind: SessionHookBlockInputKind; source?: SessionHookBlockSource }

const senderName = (sender: AgentMessageSender): string => sender.name ?? sender.party.address

/**
 * What the blocked input was. A thread-scope block follows the delivery Orca journaled just before it, which names
 * its source; a block inside a turn can only be the provider's own task notice.
 */
export function classifyBlockedInput(
  mark: AgentJournalHookBlock,
  blockRow: AgentJournalRenderItem,
  latestPrompt: AgentJournalRenderItem | null
): BlockedInput {
  const prompt = latestPrompt?.body.kind === 'message' ? latestPrompt.body : null
  const adjacent =
    latestPrompt !== null &&
    prompt?.role === 'user' &&
    blockRow.turnScope?.kind === 'thread' &&
    blockRow.sequence - latestPrompt.sequence <= 1 &&
    blockRow.sequence >= latestPrompt.sequence
  if (adjacent && prompt) {
    const from = prompt.from
    if (!from) {
      return { kind: 'person' }
    }
    const names = from.senders.map(senderName)
    const orchestration = from.orchestration
    if (orchestration?.message === 'task') {
      return {
        kind: 'task',
        source: { dispatchId: orchestration.dispatchId, taskId: orchestration.taskId }
      }
    }
    if (orchestration?.message === 'mail-notice') {
      return {
        kind: 'mail',
        source: {
          ...(orchestration.dispatchId ? { dispatchId: orchestration.dispatchId } : {}),
          messageIds: orchestration.messages.map((message) => message.messageId),
          from: names
        }
      }
    }
    return { kind: 'unknown', ...(names.length > 0 ? { source: { from: names } } : {}) }
  }
  if (mark.taskNotification) {
    const { taskId } = mark.taskNotification
    return { kind: 'task-notification', ...(taskId ? { source: { taskId } } : {}) }
  }
  return { kind: 'unknown' }
}
