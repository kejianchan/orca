// Module-level because React Compiler cannot compile try/finally inside a component or hook.

/** Runs `work` with `busy` set true until it settles, whether it returns or throws. */
export async function whileBusy<T>(
  setBusy: (busy: boolean) => void,
  work: () => Promise<T>
): Promise<T> {
  setBusy(true)
  try {
    return await work()
  } finally {
    setBusy(false)
  }
}
