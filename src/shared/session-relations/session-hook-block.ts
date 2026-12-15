// What the Orchestration Board shows for a session whose input a hook blocked. Kept in the board's own store,
// never in the relation records or the orchestration database.

/** `person` input is never recorded, so it is not a kind here. */
export type SessionHookBlockInputKind = 'task' | 'mail' | 'task-notification' | 'unknown'

export type SessionHookBlockSource = {
  dispatchId?: string
  messageIds?: string[]
  /** Senders of the blocked mail, as Orca names them. */
  from?: string[]
  taskId?: string
}

/** `notice-blocked`: the blocked input was this feature's own notice. `no-dispatcher`: nobody to tell. */
export type SessionHookBlockSuppressed = 'notice-blocked' | 'no-dispatcher'

export type SessionHookBlock = {
  /** Blocks merged into this record: same session and reason within two minutes. */
  count: number
  latestAt: number
  inputKind: SessionHookBlockInputKind
  source?: SessionHookBlockSource
  /** The hook's own words, cut to 500 characters. */
  reason: string
  /** The mailbox told and the notice's message id; null when nobody was told. */
  notified: { to: string; messageId: string } | null
  suppressed: SessionHookBlockSuppressed | null
}

/** The blocked session's Orca session id, and the workspace it sits in when known. */
export type SessionHookBlockEntry = SessionHookBlock & {
  sessionId: string
  workspaceId?: string
}

export type SessionHookBlockClearResult = { ok: true; cleared: boolean }

/** Main tells every window the board's hook blocks changed; the board re-reads its relations. */
export const SESSION_HOOK_BLOCKS_CHANGED_CHANNEL = 'aiVault:sessionHookBlocksChanged'
