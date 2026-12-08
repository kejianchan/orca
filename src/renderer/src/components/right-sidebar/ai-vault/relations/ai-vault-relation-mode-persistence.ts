import type { AiVaultRelationMode } from './AiVaultRelationViewToggle'

export const AI_VAULT_RELATION_MODE_STORAGE_KEY = 'orca.aiVault.relationMode.v1'

type ModeStorage = Pick<Storage, 'getItem' | 'setItem'>

function rendererStorage(): ModeStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** A missing, unreadable or unknown saved value is the list. */
export function readAiVaultRelationMode(
  storage: ModeStorage | null = rendererStorage()
): AiVaultRelationMode {
  try {
    return storage?.getItem(AI_VAULT_RELATION_MODE_STORAGE_KEY) === 'tree' ? 'tree' : 'list'
  } catch {
    return 'list'
  }
}

export function writeAiVaultRelationMode(
  mode: AiVaultRelationMode,
  storage: ModeStorage | null = rendererStorage()
): void {
  try {
    storage?.setItem(AI_VAULT_RELATION_MODE_STORAGE_KEY, mode)
  } catch {
    // An unwritable store only costs the remembered choice.
  }
}
