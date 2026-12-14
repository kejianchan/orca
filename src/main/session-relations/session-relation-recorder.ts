import { chatPaneKeySessionId } from '../../shared/agent-session/view/chat-pane-address'
import type {
  SessionRelation,
  SessionRelationEnd
} from '../../shared/session-relations/session-relation-types'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'

/** The few dispatch columns relation recording reads. */
export type RelationDispatch = {
  id: string
  creator_pane_key: string | null
  creator_orca_session_id: string | null
}

export type RelationStatusEvent = {
  paneKey: string
  providerSession?: { id: string }
  /** The workspace the hook reported the pane in, when it did. */
  worktreeId?: string
  isReplay?: boolean
  restoredUnconfirmed?: boolean
  payload: { agentType?: string }
}

export type SessionRelationRecorderDeps = {
  hasAnyDispatches: () => boolean
  /** The active dispatch whose worker runs in this pane (terminal pane key or chat pane key). */
  findActiveDispatch: (paneKey: string) => RelationDispatch | undefined
  /** A chat's current provider conversation, by its Orca session id. */
  chatProviderSession: (orcaSessionId: string) => SessionRelationEnd | null
  /** A chat's workspace, by its Orca session id; null when the chat is unknown. */
  chatWorkspace?: (orcaSessionId: string) => string | null
  /** The workspace the worker runs in, in any workspace id form; null when nothing places it. */
  childWorkspace?: (event: RelationStatusEvent, dispatch: RelationDispatch) => string | null
  /** A terminal pane's latest provider conversation. */
  terminalProviderSession: (paneKey: string) => SessionRelationEnd | null
  record: (relation: SessionRelation) => Promise<boolean>
  now: () => number
}

const LOOKUP_INTERVAL_MS = 2_000
const MAX_TRACKED = 2_000

/** Turns worker status events into permanent parent→child records, one per dispatch; reads only, never touches the status or dispatch flow. */
export function createSessionRelationRecorder(deps: SessionRelationRecorderDeps): {
  observe: (event: RelationStatusEvent) => void
} {
  // Per pane conversation: the last dispatch recorded, and when it was last looked up.
  const recordedDispatch = new Map<string, string>()
  const lastLookupAt = new Map<string, number>()

  const childOf = (event: RelationStatusEvent): SessionRelationEnd | null => {
    const agent = event.payload.agentType
    if (event.providerSession?.id && agent) {
      return { agent, sessionId: event.providerSession.id }
    }
    const chatId = chatPaneKeySessionId(event.paneKey)
    return chatId ? deps.chatProviderSession(chatId) : null
  }

  type Parent = Pick<SessionRelation, 'parent' | 'parentOrcaSessionId' | 'parentWorkspaceId'>

  const parentOf = (dispatch: RelationDispatch): Parent | null => {
    const chatId = dispatch.creator_orca_session_id
    const chat = chatId ? deps.chatProviderSession(chatId) : null
    if (chat && chatId) {
      // The chat outlives its provider conversation (/clear starts a new one), so it is kept beside it.
      const workspace = deps.chatWorkspace?.(chatId) ?? null
      return {
        parent: chat,
        parentOrcaSessionId: chatId,
        ...(workspace ? { parentWorkspaceId: workspace } : {})
      }
    }
    const terminal = dispatch.creator_pane_key
      ? deps.terminalProviderSession(dispatch.creator_pane_key)
      : null
    return terminal ? { parent: terminal } : null
  }

  // A workspace lookup that fails costs only the workspace, never the record.
  const workspaceOf = (event: RelationStatusEvent, dispatch: RelationDispatch): string | null => {
    try {
      return normalizeSessionRelationWorkspaceId(deps.childWorkspace?.(event, dispatch))
    } catch (error) {
      console.warn('[session-relations] could not resolve the worker workspace:', error)
      return null
    }
  }

  const observe = (event: RelationStatusEvent): void => {
    if (event.isReplay || event.restoredUnconfirmed || !deps.hasAnyDispatches()) {
      return
    }
    const key = `${event.paneKey}|${event.providerSession?.id ?? ''}`
    const now = deps.now()
    // A follow-up dispatch reuses the same worker conversation, so a recorded pane is still looked up, just not on every event.
    if (now - (lastLookupAt.get(key) ?? -Infinity) < LOOKUP_INTERVAL_MS) {
      return
    }
    lastLookupAt.delete(key)
    lastLookupAt.set(key, now)
    if (lastLookupAt.size > MAX_TRACKED) {
      const oldest = lastLookupAt.keys().next().value!
      lastLookupAt.delete(oldest)
      recordedDispatch.delete(oldest)
    }
    try {
      const dispatch = deps.findActiveDispatch(event.paneKey)
      if (!dispatch || recordedDispatch.get(key) === dispatch.id) {
        return
      }
      const child = childOf(event)
      const parent = child ? parentOf(dispatch) : null
      if (!child || !parent || parent.parent.sessionId === child.sessionId) {
        return
      }
      recordedDispatch.set(key, dispatch.id)
      const childWorkspaceId = workspaceOf(event, dispatch)
      void deps
        .record({
          ...parent,
          child,
          dispatchId: dispatch.id,
          recordedAt: now,
          ...(childWorkspaceId ? { childWorkspaceId } : {})
        })
        .catch((error: unknown) => {
          console.warn('[session-relations] could not record relation:', error)
        })
    } catch (error) {
      console.warn('[session-relations] could not resolve relation:', error)
    }
  }
  return { observe }
}
