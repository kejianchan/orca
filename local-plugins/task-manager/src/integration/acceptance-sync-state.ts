// dispatch-accept.json 的建立与条目。
import { readSyncState, writeSyncState, type SyncState } from '../storage/dispatch-accept-store'

/** 读列表与对账同时发现没有记录文件时只建一次，免得后写的盖掉已记的条目。 */
export function createSyncStateLoader(): (dataDir: string) => Promise<SyncState> {
  let creating: Promise<SyncState> | null = null

  async function loadState(dataDir: string): Promise<SyncState> {
    await creating?.catch(() => undefined)
    const known = await readSyncState(dataDir)
    if (known) {
      return known
    }
    if (creating) {
      return loadState(dataDir)
    }
    const fresh = { enabledAt: new Date().toISOString(), entries: {} }
    creating = writeSyncState(dataDir, fresh).then(() => fresh)
    try {
      return await creating
    } finally {
      creating = null
    }
  }

  return loadState
}
