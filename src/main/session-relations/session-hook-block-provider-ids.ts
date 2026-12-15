import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  listStructuredProviderSessionOwnership,
  type StructuredProviderSessionOwnership
} from '../native-chat/agent-session-wire/host/structured-provider-session-ownership'

/**
 * Maps between an Orca chat session id (the key hook blocks are stored under) and the provider session ids the board
 * uses for its nodes. A chat owns several provider sessions once it was cleared or restarted.
 */
export type HookBlockProviderIds = {
  providerIdsOf: (orcaSessionId: string) => string[]
  orcaIdOf: (providerSessionId: string) => string | null
}

export function createHookBlockProviderIds(
  listOwnership: () => readonly Pick<
    StructuredProviderSessionOwnership,
    'sessionId' | 'providerSessionId'
  >[]
): HookBlockProviderIds {
  return {
    providerIdsOf: (orcaSessionId) => [
      ...new Set(
        listOwnership()
          .filter((entry) => entry.sessionId === orcaSessionId)
          .map((entry) => entry.providerSessionId)
      )
    ],
    orcaIdOf: (providerSessionId) =>
      listOwnership().find((entry) => entry.providerSessionId === providerSessionId)?.sessionId ??
      null
  }
}

/** Reads the live structured-agent host; with no host nothing maps and ids stay as Orca ids. */
export const liveHookBlockProviderIds: HookBlockProviderIds = createHookBlockProviderIds(() => {
  const host = getStructuredAgentSessionHost()
  return host ? listStructuredProviderSessionOwnership(host.deps.store.listConversations()) : []
})
