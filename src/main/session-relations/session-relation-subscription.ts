import { chatPaneKeySessionId } from '../../shared/agent-session/view/chat-pane-address'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { installHookBlockEscalation } from '../runtime/orchestration/workers/hook-blocks/install-hook-block-escalation'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { listStructuredProviderSessionOwnership } from '../native-chat/agent-session-wire/host/structured-provider-session-ownership'
import { getSessionRelationStore } from './session-relation-store'
import { sessionRelationChatWorkspace } from './session-relation-chat-workspace'
import { createSessionRelationRecorder, type RelationDispatch } from './session-relation-recorder'
import { readWorkerPlaces, workerPlaceWorkspace } from './session-relation-child-workspace-backfill'

/** Subscribes to worker status and records which conversation dispatched which; read-only toward status and orchestration. */
export function installSessionRelationSubscription(
  runtime: OrcaRuntimeService,
  userDataPath: string
): () => void {
  const store = getSessionRelationStore(userDataPath)
  const recorder = createSessionRelationRecorder({
    hasAnyDispatches: () =>
      runtime.parts.orchestration
        .getExistingOrchestrationDb()
        ?.dispatchLookup.hasAnyDispatchContexts() ?? false,
    findActiveDispatch: (paneKey) => {
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      if (!db) {
        return undefined
      }
      const byPane = db.dispatchLookup.findActiveDispatchForAssignee('', paneKey)
      if (byPane) {
        return byPane
      }
      const chatId = chatPaneKeySessionId(paneKey)
      return chatId ? findByAssigneeSession(db, chatId) : undefined
    },
    chatProviderSession: (orcaSessionId) => {
      const host = getStructuredAgentSessionHost()
      const head = host
        ? listStructuredProviderSessionOwnership(host.deps.store.listConversations()).findLast(
            (entry) => entry.sessionId === orcaSessionId && entry.role === 'head'
          )
        : undefined
      return head ? { agent: head.provider, sessionId: head.providerSessionId } : null
    },
    chatWorkspace: sessionRelationChatWorkspace,
    // A chat worker sits in its chat's workspace; a terminal worker where its hook reported it, else where
    // worker-start placed it.
    childWorkspace: (event, dispatch) => {
      const chatId = chatPaneKeySessionId(event.paneKey)
      const chat = chatId ? sessionRelationChatWorkspace(chatId) : null
      if (chat) {
        return chat
      }
      if (event.worktreeId) {
        return event.worktreeId
      }
      const db = runtime.parts.orchestration.getExistingOrchestrationDb()
      return db
        ? workerPlaceWorkspace(readWorkerPlaces(db, [dispatch.id]).get(dispatch.id), undefined)
        : null
    },
    terminalProviderSession: (paneKey) => {
      let row: ReturnType<typeof agentHookServer.getStatusSnapshotForPane>[number] | undefined
      for (const entry of agentHookServer.getStatusSnapshotForPane(paneKey)) {
        if (
          entry.providerSession &&
          entry.agentType &&
          (!row || entry.receivedAt > row.receivedAt)
        ) {
          row = entry
        }
      }
      return row?.providerSession && row.agentType
        ? { agent: row.agentType, sessionId: row.providerSession.id }
        : null
    },
    record: (relation) => store.record(relation),
    now: () => Date.now()
  })
  const stopRecording = agentHookServer.subscribeEnrichedStatus((event) => recorder.observe(event))
  const stopHookBlocks = installHookBlockEscalation(runtime, userDataPath)
  return () => {
    stopRecording()
    stopHookBlocks()
  }
}

function findByAssigneeSession(
  db: NonNullable<
    ReturnType<OrcaRuntimeService['parts']['orchestration']['getExistingOrchestrationDb']>
  >,
  orcaSessionId: string
): RelationDispatch | undefined {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the statement selects exactly the columns RelationDispatch names.
  return db.db
    .prepare(
      `SELECT id, creator_pane_key, creator_orca_session_id FROM dispatch_contexts
       WHERE assignee_orca_session_id = ? AND status IN ('pending', 'dispatched')
       ORDER BY rowid DESC LIMIT 1`
    )
    .get(orcaSessionId) as RelationDispatch | undefined
}
