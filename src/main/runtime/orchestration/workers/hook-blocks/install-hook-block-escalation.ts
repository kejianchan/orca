import type { OrcaRuntimeService } from '../../../orca-runtime'
import { setHookBlockedInputListener } from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'
import { readAgentSessionRecordStore } from '../../addressing/session-lineage/structured-session-lineage'
import { installSessionHookBlockBroadcast } from '../../../../session-relations/session-hook-block-board'
import { getBoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { botHookBlockTarget } from '../../../../bots/bot-hook-block-target'
import { createHookBlockEscalation } from './hook-block-escalation'

/** Starts watching structured chats for inputs a hook blocked; the returned function stops it. */
export function installHookBlockEscalation(
  runtime: OrcaRuntimeService,
  userDataPath: string
): () => void {
  const store = getBoardHookBlockStore(userDataPath)
  const escalate = createHookBlockEscalation({
    store,
    getDb: () => runtime.getExistingOrchestrationDb(),
    notify: (handle, type) => runtime.notifyMessageArrived(handle, type),
    sessionName: (sessionId) =>
      readAgentSessionRecordStore()?.getRecord(sessionId)?.conversationName ?? null,
    botTarget: (sessionId) => botHookBlockTarget(runtime, sessionId)
  })
  setHookBlockedInputListener((input) => void escalate(input))
  const stopBroadcast = installSessionHookBlockBroadcast(store)
  return () => {
    setHookBlockedInputListener(null)
    stopBroadcast()
  }
}
