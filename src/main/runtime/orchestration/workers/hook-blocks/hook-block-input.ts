import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentMessageSender } from '../../../../../shared/agent-session/journal/agent-session-message-source'
import type { AgentJournalHookBlock } from '../../../../../shared/agent-session/journal/agent-session-hook-block'
import type {
  SessionHookBlockInputKind,
  SessionHookBlockSource
} from '../../../../../shared/session-relations/session-hook-block'
import type { HookBlockedInput } from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'

export type BlockedInput =
  /** Typed by a person at the composer: they saw the refusal, so nothing is escalated. */
  | { kind: 'person' }
  | {
      kind: SessionHookBlockInputKind
      source?: SessionHookBlockSource
      /** The refused text quoted one of Orca's own notices, whatever delivery carried it. */
      noticeCopy?: true
    }

const senderName = (sender: AgentMessageSender): string => sender.name ?? sender.party.address

/** What a delivery Orca journaled says about its source. */
function classifyDelivery(from: AgentJournalMessageItem['from']): BlockedInput {
  if (!from) {
    return { kind: 'person' }
  }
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
        from: from.senders.map(senderName)
      }
    }
  }
  const addresses = from.senders.map(senderName)
  return { kind: 'unknown', ...(addresses.length > 0 ? { source: { from: addresses } } : {}) }
}

/**
 * What the blocked input was. A thread-scope block follows the delivery Orca journaled just before it, which names
 * its source. A block inside a turn is the provider's own task notice, or a delivery Orca journaled earlier that the
 * provider never took.
 */
export async function classifyBlockedInput(
  mark: AgentJournalHookBlock,
  blockRow: AgentJournalRenderItem,
  reads: Pick<HookBlockedInput, 'readLatestPrompt' | 'readUndeliveredPrompt'>
): Promise<BlockedInput> {
  const withCopy = (blocked: BlockedInput): BlockedInput =>
    mark.noticeCopy && blocked.kind !== 'person' ? { ...blocked, noticeCopy: true } : blocked
  const latestPrompt = await reads.readLatestPrompt()
  const prompt = latestPrompt?.body.kind === 'message' ? latestPrompt.body : null
  const adjacent =
    latestPrompt !== null &&
    prompt?.role === 'user' &&
    blockRow.turnScope?.kind === 'thread' &&
    blockRow.sequence - latestPrompt.sequence <= 1 &&
    blockRow.sequence >= latestPrompt.sequence
  if (adjacent && prompt) {
    return withCopy(classifyDelivery(prompt.from))
  }
  if (mark.taskNotification) {
    const { taskId } = mark.taskNotification
    return withCopy({ kind: 'task-notification', ...(taskId ? { source: { taskId } } : {}) })
  }
  if (blockRow.turnScope?.kind !== 'thread') {
    const undelivered = await reads.readUndeliveredPrompt()
    if (undelivered) {
      return withCopy(classifyDelivery(undelivered.from))
    }
  }
  return withCopy({ kind: 'unknown' })
}

function messageText(body: AgentJournalMessageItem): string | null {
  const text = body.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
  return text || null
}

/** The text the hook refused, when the journal still holds it; null when it cannot be told. */
export async function readBlockedPromptText(
  blockRow: AgentJournalRenderItem,
  reads: Pick<HookBlockedInput, 'readLatestPrompt' | 'readUndeliveredPrompt'>
): Promise<string | null> {
  const undelivered =
    blockRow.turnScope?.kind === 'thread' ? null : await reads.readUndeliveredPrompt()
  if (undelivered) {
    return messageText(undelivered)
  }
  const latest = await reads.readLatestPrompt()
  return latest?.body.kind === 'message' && latest.body.role === 'user'
    ? messageText(latest.body)
    : null
}
