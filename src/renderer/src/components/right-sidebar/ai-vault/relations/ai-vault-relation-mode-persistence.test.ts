import { describe, expect, it } from 'vitest'
import {
  AI_VAULT_RELATION_MODE_STORAGE_KEY,
  readAiVaultRelationMode,
  writeAiVaultRelationMode
} from './ai-vault-relation-mode-persistence'

function memoryStorage(initial?: string) {
  const data = new Map<string, string>()
  if (initial !== undefined) {
    data.set(AI_VAULT_RELATION_MODE_STORAGE_KEY, initial)
  }
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value)
  }
}

describe('relation mode persistence', () => {
  it('reads back what was written', () => {
    const storage = memoryStorage()
    writeAiVaultRelationMode('tree', storage)
    expect(readAiVaultRelationMode(storage)).toBe('tree')
    writeAiVaultRelationMode('list', storage)
    expect(readAiVaultRelationMode(storage)).toBe('list')
  })

  it('defaults to the list when nothing or something invalid is saved', () => {
    expect(readAiVaultRelationMode(memoryStorage())).toBe('list')
    expect(readAiVaultRelationMode(memoryStorage('garbage'))).toBe('list')
    expect(readAiVaultRelationMode(null)).toBe('list')
  })
})
