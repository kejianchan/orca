import type { RuntimeTerminalFocus } from './runtime-terminal-contracts'

/** `superseded`: a newer focus request replaced this one, so it did not navigate. */
export type SupersedableTerminalFocus = RuntimeTerminalFocus & { superseded?: true }

export function supersededTerminalFocus(focus: RuntimeTerminalFocus): SupersedableTerminalFocus {
  return { ...focus, navigated: false, superseded: true }
}
