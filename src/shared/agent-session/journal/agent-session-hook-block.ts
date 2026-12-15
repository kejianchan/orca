// A "Blocked by hook" row's structured mark; the display text stays the row's own.

/** What the provider's blocked-prompt report says about the input, never the input itself. */
export type AgentJournalHookBlock = {
  reason: string
  /** The blocked input was Claude's own background-task or subagent completion notice. */
  taskNotification?: { taskId?: string }
}
