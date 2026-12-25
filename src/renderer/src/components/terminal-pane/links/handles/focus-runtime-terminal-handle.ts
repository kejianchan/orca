import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import type { SupersedableTerminalFocus } from '../../../../../../shared/terminal/runtime/superseded-terminal-focus'

/** Asks the handle's host to show its terminal; false when it did not navigate. */
export async function focusRuntimeTerminalHandle(
  handle: string,
  runtimeEnvironmentId: string | null,
  signal?: AbortSignal,
  notNavigated?: (why: 'superseded' | 'failed') => void
): Promise<boolean> {
  const target = runtimeTargetForOwnerEnvironment(runtimeEnvironmentId)
  const params = { terminal: handle, navigation: 'host' }
  type Result = { focus: SupersedableTerminalFocus }
  const { focus } = await callRuntimeRpc<Result>(target, 'terminal.focus', params, { signal })
  if (focus.navigated !== true) {
    notNavigated?.(focus.superseded ? 'superseded' : 'failed')
  }
  return focus.navigated === true
}
