import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'

/** The workspace an Orca chat lives in, by its Orca session id; null when no chat host runs or the chat is gone. */
export function sessionRelationChatWorkspace(orcaSessionId: string): string | null {
  const host = getStructuredAgentSessionHost()
  return host?.deps.store.getConversation(orcaSessionId)?.location.workspaceId ?? null
}
