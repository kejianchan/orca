import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { installSessionRelationSubscription } from './session-relation-subscription'
import { installDispatchWorkspaceReopen } from '../runtime/orchestration/workspace-status/install-dispatch-workspace-reopen'
import { setSessionRelationDispatchSource } from './session-relation-dispatch-source'
import { setSessionRelationBoardSource } from './session-relation-board-facts'
import { runtimeSessionRelationBoardSource } from './session-relation-board-runtime-source'
import { installReviewChecklistRuntime } from './review-checklist-runtime'
import { setChatReviewSource } from './chat-reviews'
import { setReportFolderPathSource } from './report-path'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'

/** Wires the Orchestration Board's runtime sources and subscriptions into the desktop core. */
export function installOrchestrationBoard(
  runtime: OrcaRuntimeService,
  store: Parameters<typeof installDispatchWorkspaceReopen>[1],
  paths: { userData: string; isPackaged: boolean }
): void {
  installSessionRelationSubscription(runtime, paths.userData)
  installDispatchWorkspaceReopen(runtime, store)
  setSessionRelationDispatchSource(() => runtime.parts.orchestration.getExistingOrchestrationDb())
  setSessionRelationBoardSource(runtimeSessionRelationBoardSource(runtime))
  setChatReviewSource({
    db: () => runtime.parts.orchestration.getOrchestrationDb(),
    isHomeChat: (chatSessionId) => {
      const rootOf = createChatOrcaSessionIdResolver()
      return runtime.parts.bots.records
        .list()
        .some((bot) => bot.chatSessionId && rootOf(bot.chatSessionId) === chatSessionId)
    }
  })
  setReportFolderPathSource(
    (id) => runtime.parts.host.requireStore().getFolderWorkspace?.(id)?.folderPath ?? null
  )
  installReviewChecklistRuntime(runtime, paths)
}
