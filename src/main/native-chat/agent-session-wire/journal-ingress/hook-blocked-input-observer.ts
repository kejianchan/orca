import type {
  AgentJournalItemBody,
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHistoryJournal } from './structured-agent-session-journal-views'

export type HookBlockedInput = {
  sessionId: string
  /** The committed "Blocked by hook" row. */
  item: AgentJournalRenderItem
  /** The newest root user prompt row, which is the delivery a thread-scope block refused. */
  readLatestPrompt: () => Promise<AgentJournalRenderItem | null>
  /**
   * The newest Orca-written delivery before the block whose provider never took it (still pending or unknown):
   * what a block in the middle of a turn refused, when the delivery row is no longer next to it.
   */
  readUndeliveredPrompt: () => Promise<AgentJournalMessageItem | null>
}

type HookBlockedInputListener = (input: HookBlockedInput) => void

let listener: HookBlockedInputListener | null = null

/** One process-wide listener; the journal sink reports every committed hook-blocked input to it. */
export function setHookBlockedInputListener(next: HookBlockedInputListener | null): void {
  listener = next
}

function isHookBlockRow(body: AgentJournalItemBody): boolean {
  return body.kind === 'status' && 'hookBlock' in body && body.hookBlock !== undefined
}

async function readUndeliveredPrompt(
  journal: StructuredAgentSessionHistoryJournal | null,
  blockSequence: number
): Promise<AgentJournalMessageItem | null> {
  if (!journal) {
    return null
  }
  const { submissions } = await journal.reads.input({ kind: 'unsettled-submissions' })
  // Submissions come oldest first; the newest one sent before the block is the nearest candidate.
  for (const submission of submissions.toReversed()) {
    if (
      submission.submittedSequence !== undefined &&
      submission.submittedSequence >= blockSequence
    ) {
      continue
    }
    const body = await journal.reads.submissionBody(submission.clientMessageId)
    if (body?.role === 'user' && body.from) {
      return body
    }
  }
  return null
}

/** Wraps a row's commit callback so a hook-blocked row also reaches the listener; never throws into the write. */
type Committed = (item: AgentJournalRenderItem, epoch: string) => void

export function withHookBlockedInputReport(
  sessionId: string,
  body: AgentJournalItemBody,
  journal: () => StructuredAgentSessionHistoryJournal | null,
  onCommitted: Committed | undefined
): Committed | undefined {
  if (!listener || !isHookBlockRow(body)) {
    return onCommitted
  }
  return (item, epoch) => {
    onCommitted?.(item, epoch)
    try {
      listener?.({
        sessionId,
        item,
        readLatestPrompt: async () => (await journal()?.reads.promptItem('last')) ?? null,
        readUndeliveredPrompt: () => readUndeliveredPrompt(journal(), item.sequence)
      })
    } catch (error) {
      console.warn('[hook-block] could not report a blocked input', error)
    }
  }
}
