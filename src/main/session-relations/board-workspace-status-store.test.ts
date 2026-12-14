import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BOARD_WORKSPACE_STATUS_FILE,
  BoardWorkspaceStatusStore
} from './board-workspace-status-store'
import {
  isBoardWorkspaceStatusArgs,
  parseBoardWorkspaceStatusArgs,
  setBoardWorkspaceStatusFromBoard
} from './board-workspace-status-set'

describe('BoardWorkspaceStatusStore', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'board-workspace-status-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('records a status per workspace and keeps it across restarts', async () => {
    const store = new BoardWorkspaceStatusStore(dir)
    expect(await store.get('repo::/w/a')).toBeNull()
    expect(await store.set('repo::/w/a', 'pending-release', 'board', 10)).toBe(true)
    expect(await store.set('folder:f1', 'released', 'board', 11)).toBe(true)

    const reopened = new BoardWorkspaceStatusStore(dir)
    expect(await reopened.list()).toEqual({
      'repo::/w/a': { status: 'pending-release', updatedAt: 10, source: 'board' },
      'folder:f1': { status: 'released', updatedAt: 11, source: 'board' }
    })
  })

  it('reads board keys and bare ids as the same workspace', async () => {
    const store = new BoardWorkspaceStatusStore(dir)
    await store.set('worktree:repo::/w/a', 'awaiting-acceptance', 'board', 10)
    expect((await store.get('repo::/w/a'))?.status).toBe('awaiting-acceptance')
    expect(Object.keys(await store.list())).toEqual(['repo::/w/a'])
  })

  it('refuses a blank workspace id', async () => {
    const store = new BoardWorkspaceStatusStore(dir)
    expect(await store.set(' ', 'released', 'board')).toBe(false)
    expect(await store.list()).toEqual({})
  })

  it('drops unknown statuses and sets aside an unreadable file', async () => {
    await writeFile(
      join(dir, BOARD_WORKSPACE_STATUS_FILE),
      JSON.stringify({
        version: 1,
        statuses: {
          'repo::/w/a': { status: 'released', updatedAt: 5, source: 'dispatch' },
          'repo::/w/b': { status: 'completed', updatedAt: 5, source: 'board' }
        }
      })
    )
    expect(await new BoardWorkspaceStatusStore(dir).list()).toEqual({
      'repo::/w/a': { status: 'released', updatedAt: 5, source: 'dispatch' }
    })

    await writeFile(join(dir, BOARD_WORKSPACE_STATUS_FILE), '{not json')
    expect(await new BoardWorkspaceStatusStore(dir).list()).toEqual({})
    expect((await readdir(dir)).some((name) => name.includes('.corrupt-'))).toBe(true)
  })

  it('writes nothing when the status is unchanged', async () => {
    const store = new BoardWorkspaceStatusStore(dir)
    await store.set('repo::/w/a', 'released', 'board', 10)
    await store.set('repo::/w/a', 'released', 'board', 99)
    const file = JSON.parse(await readFile(join(dir, BOARD_WORKSPACE_STATUS_FILE), 'utf8'))
    expect(file.statuses['repo::/w/a'].updatedAt).toBe(10)
  })
})

describe('setBoardWorkspaceStatusFromBoard', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'board-workspace-status-set-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('tells workspace picks apart from dispatch marks', () => {
    expect(isBoardWorkspaceStatusArgs({ workspaceId: 'x', boardStatus: 'released' })).toBe(true)
    expect(isBoardWorkspaceStatusArgs({ dispatchId: 'd', completed: true })).toBe(false)
    expect(isBoardWorkspaceStatusArgs(null)).toBe(false)
  })

  it('accepts only a known status for a named workspace', () => {
    expect(
      parseBoardWorkspaceStatusArgs({ workspaceId: 'worktree:r::/w', boardStatus: 'released' })
    ).toEqual({ workspaceId: 'r::/w', status: 'released' })
    expect(
      parseBoardWorkspaceStatusArgs({ workspaceId: 'r::/w', boardStatus: 'completed' })
    ).toBeNull()
    expect(parseBoardWorkspaceStatusArgs({ workspaceId: '', boardStatus: 'released' })).toBeNull()
    expect(parseBoardWorkspaceStatusArgs({ workspaceId: 7, boardStatus: 'released' })).toBeNull()
  })

  it('saves a valid pick with the board as its source', async () => {
    const store = new BoardWorkspaceStatusStore(dir)
    expect(
      await setBoardWorkspaceStatusFromBoard(
        store,
        { workspaceId: 'r::/w', boardStatus: 'pending-release' },
        42
      )
    ).toEqual({ ok: true })
    expect(await store.get('r::/w')).toEqual({
      status: 'pending-release',
      updatedAt: 42,
      source: 'board'
    })
    expect(
      await setBoardWorkspaceStatusFromBoard(store, { workspaceId: 'r::/w', boardStatus: 'x' })
    ).toEqual({
      ok: false,
      reason: 'unknown'
    })
  })
})
