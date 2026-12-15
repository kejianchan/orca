import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

import {
  BOARD_HOOK_BLOCK_FILE,
  BoardHookBlockStore,
  type StoredHookBlock
} from './board-hook-block-store'
import { attachSessionHookBlocks } from './session-hook-block-board'
import { createHookBlockProviderIds } from './session-hook-block-provider-ids'
import type { SessionRelationsResult } from '../../shared/session-relations/session-relation-types'

const ORCA = 'orca-session-1'
const LATER = 'orca-session-2'
const ownership = [
  { sessionId: ORCA, providerSessionId: 'prov-a' },
  { sessionId: ORCA, providerSessionId: 'prov-b' },
  { sessionId: LATER, providerSessionId: 'prov-c' }
]
const ids = createHookBlockProviderIds(() => ownership)
const empty = createHookBlockProviderIds(() => [])
const emptyResult: SessionRelationsResult = { relations: [], workspaceStatuses: {} }

let dir: string
let store: BoardHookBlockStore

function record(): StoredHookBlock {
  return {
    count: 1,
    latestAt: 10,
    firstAt: 10,
    inputKind: 'task',
    reason: 'blocked',
    notified: null,
    suppressed: null
  }
}

async function listed(provider = ids): Promise<{ sessionId: string; orcaSessionId?: string }[]> {
  const result = await attachSessionHookBlocks(
    emptyResult,
    store,
    () => null,
    provider.providerIdsOf
  )
  return (result.sessionHookBlocks ?? []).map(({ sessionId, orcaSessionId }) => ({
    sessionId,
    orcaSessionId
  }))
}

/** What the clear handler does with the id the board sends. */
function clear(id: string, provider = ids): boolean {
  return store.clear(provider.orcaIdOf(id) ?? id)
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'hook-block-ids-'))
  store = new BoardHookBlockStore(dir)
  await store.ready
  store.add(ORCA, record())
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it('lists one entry per provider session, keyed by provider id and carrying the Orca id', async () => {
  expect(await listed()).toEqual([
    { sessionId: 'prov-a', orcaSessionId: ORCA },
    { sessionId: 'prov-b', orcaSessionId: ORCA }
  ])
})

it('dismisses by provider id, writes dismissedAt to disk and stops listing it', async () => {
  const changes = vi.fn()
  store.onChange(changes)
  expect(clear('prov-a')).toBe(true)
  expect(changes).toHaveBeenCalled()
  expect(await listed()).toEqual([])
  expect(clear('prov-b')).toBe(false)
  await vi.waitFor(() => {
    const saved = JSON.parse(readFileSync(join(dir, BOARD_HOOK_BLOCK_FILE), 'utf8'))
    expect(saved.sessions[ORCA].records[0].dismissedAt).toEqual(expect.any(Number))
  })
})

it('dismisses by the Orca id too', async () => {
  expect(clear(ORCA)).toBe(true)
  expect(await listed()).toEqual([])
})

it('dismisses by either of two provider ids of the same chat', () => {
  expect(clear('prov-b')).toBe(true)
})

it('keeps the Orca id when no provider session is known, and dismisses by it', async () => {
  expect(await listed(empty)).toEqual([{ sessionId: ORCA, orcaSessionId: ORCA }])
  expect(clear(ORCA, empty)).toBe(true)
  expect(await listed(empty)).toEqual([])
})

it('does not dismiss another chat through an unrelated id', () => {
  expect(clear('prov-c')).toBe(false)
  expect(clear('unknown')).toBe(false)
})
