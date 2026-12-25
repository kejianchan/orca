import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'

export function sessionTime(session: AiVaultSession | null): number {
  const parsed = Date.parse(session?.updatedAt ?? session?.modifiedAt ?? '')
  return Number.isNaN(parsed) ? 0 : parsed
}

/** Several hosts can list the same conversation; the most recently touched listing represents it. */
export function indexSessions(sessions: readonly AiVaultSession[]): Map<string, AiVaultSession> {
  const bySessionId = new Map<string, AiVaultSession>()
  for (const session of sessions) {
    const existing = bySessionId.get(session.sessionId)
    if (!existing || sessionTime(session) > sessionTime(existing)) {
      bySessionId.set(session.sessionId, session)
    }
  }
  return bySessionId
}
