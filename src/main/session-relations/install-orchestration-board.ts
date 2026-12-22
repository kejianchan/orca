import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { installSessionRelationSubscription } from './session-relation-subscription'
import { installDispatchWorkspaceReopen } from '../runtime/orchestration/workspace-status/install-dispatch-workspace-reopen'
import { setSessionRelationDispatchSource } from './session-relation-dispatch-source'
import { setSessionRelationBoardSource } from './session-relation-board-facts'
import { runtimeSessionRelationBoardSource } from './session-relation-board-runtime-source'
import { installReviewChecklistRuntime } from './review-checklist-runtime'

/** Wires the Orchestration Board's runtime sources and subscriptions into the desktop core. */
export function installOrchestrationBoard(
  runtime: OrcaRuntimeService,
  store: Parameters<typeof installDispatchWorkspaceReopen>[1],
  paths: { userData: string; isPackaged: boolean }
): void {
  installSessionRelationSubscription(runtime, paths.userData)
  installDispatchWorkspaceReopen(runtime, store)
  setSessionRelationDispatchSource(() => runtime.getExistingOrchestrationDb())
  setSessionRelationBoardSource(runtimeSessionRelationBoardSource(runtime))
  installReviewChecklistRuntime(runtime, paths)
}
