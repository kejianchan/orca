/**
 * The failure reasons the orchestration runtime writes when the main session ended a dispatch on purpose, never on
 * an error: `worker-stop` settles it with `stopped`, `worker-abandon` with `abandoned`. A real failure carries the
 * error text or the worker's failed report instead, so neither word can come from one.
 */
export type BoardStopReason = 'stopped' | 'abandoned'

export function boardStopReason(failureReason: string | null | undefined): BoardStopReason | null {
  return failureReason === 'stopped' || failureReason === 'abandoned' ? failureReason : null
}
