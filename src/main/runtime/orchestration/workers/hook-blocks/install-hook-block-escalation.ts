import type { OrcaRuntimeService } from '../../../orca-runtime'
import { setHookBlockedInputListener } from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'
import { readAgentSessionRecordStore } from '../../addressing/session-lineage/structured-session-lineage'
import {
  broadcastBoardDispatchBlocked,
  installSessionHookBlockBroadcast
} from '../../../../session-relations/session-hook-block-board'
import { getBoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { botHookBlockTarget } from '../../../../bots/bot-hook-block-target'
import { botOfSession } from '../../../../bots/chats/bot-session-tabs'
import { BoardDispatchLedger } from '../../../../session-relations/board-dispatch-ledger'
import {
  BoardDispatchReconciler,
  setBoardDispatchReconciler
} from '../../../../session-relations/board-dispatch-reconciler'
import { createChatOrcaSessionIdResolver } from '../../addressing/session-lineage/canonical-orca-session-id'
import type { MessagePriority, MessageType } from '../../db/orchestration-records'
import { createHookBlockEscalation } from './hook-block-escalation'

/** Starts watching structured chats for inputs a hook blocked; the returned function stops it. */
export function installHookBlockEscalation(
  runtime: OrcaRuntimeService,
  userDataPath: string
): () => void {
  const store = getBoardHookBlockStore(userDataPath)
  const dispatches = new BoardDispatchReconciler({
    ledger: new BoardDispatchLedger(userDataPath),
    store,
    makeRootOf: () => createChatOrcaSessionIdResolver(),
    botIdOf: (sessionId) => botOfSession(runtime.parts.bots.records, sessionId)?.id ?? null,
    botNameOf: (sessionId) => botOfSession(runtime.parts.bots.records, sessionId)?.name ?? null,
    sendMail: (mail) => {
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      if (!db) {
        return null
      }
      const sent = db.messages.insertMessage({
        ...mail,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the escalation only builds mails with the orchestration message type literals; the shared mail shape just types them as string.
        type: mail.type as MessageType,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: same as type; priority is one of the orchestration priority literals or absent.
        priority: mail.priority as MessagePriority | undefined
      })
      runtime.parts.mail.notifyMessageArrived(sent.to_handle, sent.type)
      return sent.id
    },
    onBlocked: broadcastBoardDispatchBlocked
  })
  setBoardDispatchReconciler(dispatches)
  const escalate = createHookBlockEscalation({
    dispatches,
    store,
    getDb: () => runtime.parts.orchestration.getExistingOrchestrationDb(),
    notify: (handle, type) => runtime.parts.mail.notifyMessageArrived(handle, type),
    sessionName: (sessionId) =>
      readAgentSessionRecordStore()?.getRecord(sessionId)?.conversationName ?? null,
    botTarget: (sessionId) => botHookBlockTarget(runtime, sessionId)
  })
  setHookBlockedInputListener((input) => void escalate(input))
  const stopBroadcast = installSessionHookBlockBroadcast(store)
  return () => {
    setHookBlockedInputListener(null)
    setBoardDispatchReconciler(null)
    stopBroadcast()
  }
}
