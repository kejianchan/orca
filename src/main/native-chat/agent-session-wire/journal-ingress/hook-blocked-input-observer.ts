import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHistoryJournal } from './structured-agent-session-journal-views'

export type HookBlockedInput = {
  sessionId: string
  /** The committed "Blocked by hook" row. */
  item: AgentJournalRenderItem
  /** The newest root user prompt row, which is the delivery a thread-scope block refused. */
  readLatestPrompt: () => Promise<AgentJournalRenderItem | null>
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
        readLatestPrompt: async () => (await journal()?.reads.promptItem('last')) ?? null
      })
    } catch (error) {
      console.warn('[hook-block] could not report a blocked input', error)
    }
  }
}
