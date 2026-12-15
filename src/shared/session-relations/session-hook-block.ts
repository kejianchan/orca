// What the Orchestration Board shows for a session whose input a hook blocked. Kept in the board's own store,
// never in the relation records or the orchestration database.

/** `person` input is never recorded, so it is not a kind here. */
/** `board-dispatch`: a review checklist dispatch the board sent; the board's own banner tells the owner. */
export type SessionHookBlockInputKind =
  | 'task'
  | 'mail'
  | 'task-notification'
  | 'board-dispatch'
  | 'unknown'

export type SessionHookBlockSource = {
  dispatchId?: string
  messageIds?: string[]
  /** Senders of the blocked mail, as Orca names them. */
  from?: string[]
  taskId?: string
  /** The board's dispatch ledger entry (`bd_…`). */
  boardDispatchId?: string
}

/** Two blocks are the same delivery when this key matches; an empty source has the empty key. */
export function hookBlockSourceKey(
  inputKind: SessionHookBlockInputKind,
  source: SessionHookBlockSource | undefined
): string {
  const sorted = (values: readonly string[] | undefined) => [...(values ?? [])].sort().join(',')
  return [
    inputKind,
    source?.dispatchId ?? '',
    source?.taskId ?? '',
    source?.boardDispatchId ?? '',
    sorted(source?.messageIds),
    sorted(source?.from)
  ].join('|')
}

/**
 * `notice-blocked`: the blocked input was this feature's own notice. `no-dispatcher`: nobody to tell.
 * `board-banner`: a board dispatch; the board's banner already tells the owner.
 */
export type SessionHookBlockSuppressed = 'notice-blocked' | 'no-dispatcher' | 'board-banner'

export type SessionHookBlock = {
  /** Blocks merged into this record: same session, delivery and reason within two minutes. */
  count: number
  latestAt: number
  inputKind: SessionHookBlockInputKind
  source?: SessionHookBlockSource
  /** The hook's own words, cut to 500 characters. */
  reason: string
  /** The mailbox told and the notice's message id; null when nobody was told. */
  notified: { to: string; messageId: string } | null
  suppressed: SessionHookBlockSuppressed | null
  /** The short reminder Orca sent the blocked session itself (task notifications only): its mailbox and message id. */
  reminded?: { to: string; messageId: string }
}

/**
 * The blocked session as the board knows it. `sessionId` is the id of the board's node: the provider's session id,
 * one entry per provider session the chat owns, or the Orca id when none is known. `orcaSessionId` is the Orca chat
 * session id the block is stored under. `workspaceId` is the workspace it sits in when known.
 */
export type SessionHookBlockEntry = SessionHookBlock & {
  sessionId: string
  orcaSessionId?: string
  workspaceId?: string
}

export type SessionHookBlockClearResult = { ok: true; cleared: boolean }

/** Main tells every window the board's hook blocks changed; the board re-reads its relations. */
export const SESSION_HOOK_BLOCKS_CHANGED_CHANNEL = 'aiVault:sessionHookBlocksChanged'
