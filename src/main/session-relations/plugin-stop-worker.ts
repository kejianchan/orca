// `orchestration.stopWorker`: the person stops one dispatch from a plugin's panel, as worker-stop does.
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { stopWorkerAndHelpers } from '../runtime/rpc/methods/orchestration/worker/worker-stop'

export type PluginStopResult =
  | { ok: true; alreadyFinished: boolean; helpersStopped: number; helpersKeptOpen?: number }
  | { ok: false; reason: 'kept_open' | 'remote' | 'unknown' | 'unconfirmed' }

export async function stopPluginOrchestrationWorker(
  runtime: OrcaRuntimeService,
  dispatchId: string
): Promise<PluginStopResult> {
  const db = runtime.parts.orchestration.getOrchestrationDb()
  if (db.federatedDispatches.getFederatedDispatch(dispatchId)) {
    return { ok: false, reason: 'remote' }
  }
  if (!db.workerDispatches.getWorkerDispatch(dispatchId)) {
    return { ok: false, reason: 'unknown' }
  }
  try {
    const receipt = await stopWorkerAndHelpers(runtime, dispatchId, undefined)
    const helpers = receipt.helpers ?? []
    if (receipt.helperStopError || helpers.some((helper) => helper.outcome === 'unconfirmed')) {
      return { ok: false, reason: 'unconfirmed' }
    }
    if (!receipt.alreadySettled && receipt.state !== 'stopped') {
      return { ok: false, reason: 'unconfirmed' }
    }
    const helpersKeptOpen = helpers.filter((helper) => helper.outcome === 'kept_open').length
    return {
      ok: true,
      ...(helpersKeptOpen > 0 ? { helpersKeptOpen } : {}),
      alreadyFinished: receipt.alreadySettled,
      helpersStopped: helpers.filter((helper) => helper.outcome === 'stopped').length
    }
  } catch (error) {
    if (error instanceof OrchestrationError && error.code === 'terminal_kept_open') {
      return { ok: false, reason: 'kept_open' }
    }
    console.warn('[plugins] a worker stop did not complete', dispatchId, error)
    return { ok: false, reason: 'unconfirmed' }
  }
}
