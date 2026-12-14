import { describe, expect, it, vi } from 'vitest'
import { createSessionRelationRecorder, type RelationDispatch } from './session-relation-recorder'
import { SessionRelationStore } from './session-relation-store'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dispatch = (over: Partial<RelationDispatch> = {}): RelationDispatch => ({
  id: 'd1',
  creator_pane_key: 'tab1:leafA',
  creator_orca_session_id: null,
  ...over
})

function setup(
  over: {
    dispatch?: RelationDispatch | undefined
    chat?: Record<string, string>
    workspace?: Record<string, string>
    childWorkspace?: () => string | null
  } = {}
) {
  const record = vi.fn().mockResolvedValue(true)
  const state = { dispatch: over.dispatch, now: 1000 }
  const recorder = createSessionRelationRecorder({
    hasAnyDispatches: () => true,
    findActiveDispatch: (paneKey) => (paneKey === 'tab2:leafB' ? state.dispatch : undefined),
    chatProviderSession: (id) =>
      over.chat?.[id] ? { agent: 'claude', sessionId: over.chat[id] } : null,
    chatWorkspace: (id) => over.workspace?.[id] ?? null,
    ...(over.childWorkspace ? { childWorkspace: over.childWorkspace } : {}),
    terminalProviderSession: (pane) =>
      pane === 'tab1:leafA' ? { agent: 'claude', sessionId: 'parent-sess' } : null,
    record,
    now: () => state.now
  })
  return { recorder, record, state }
}
const workerEvent = {
  paneKey: 'tab2:leafB',
  providerSession: { id: 'child-sess' },
  payload: { agentType: 'claude' }
}

describe('session relation recorder', () => {
  it('records a terminal coordinator → worker once', () => {
    const { recorder, record } = setup({ dispatch: dispatch() })
    recorder.observe(workerEvent)
    recorder.observe(workerEvent)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith({
      parent: { agent: 'claude', sessionId: 'parent-sess' },
      child: { agent: 'claude', sessionId: 'child-sess' },
      dispatchId: 'd1',
      recordedAt: 1000
    })
  })

  it('records a follow-up dispatch to the same worker conversation as its own relation', () => {
    const { recorder, record, state } = setup({ dispatch: dispatch() })
    recorder.observe(workerEvent)
    state.now += 5_000
    recorder.observe(workerEvent)
    expect(record).toHaveBeenCalledTimes(1)
    state.dispatch = dispatch({ id: 'd2' })
    // Looked up again only once the interval has passed.
    state.now += 500
    recorder.observe(workerEvent)
    expect(record).toHaveBeenCalledTimes(1)
    state.now += 2_000
    recorder.observe(workerEvent)
    recorder.observe(workerEvent)
    expect(record).toHaveBeenCalledTimes(2)
    expect(record.mock.calls[1][0]).toMatchObject({
      child: { agent: 'claude', sessionId: 'child-sess' },
      dispatchId: 'd2',
      recordedAt: state.now
    })
  })

  it('resolves a chat coordinator through its Orca session id', () => {
    const { recorder, record } = setup({
      dispatch: dispatch({ creator_pane_key: null, creator_orca_session_id: 'orca-chat' }),
      chat: { 'orca-chat': 'chat-provider-id' }
    })
    recorder.observe(workerEvent)
    expect(record.mock.calls[0][0].parent).toEqual({
      agent: 'claude',
      sessionId: 'chat-provider-id'
    })
    expect(record.mock.calls[0][0].parentOrcaSessionId).toBe('orca-chat')
    expect(record.mock.calls[0][0]).not.toHaveProperty('parentWorkspaceId')
  })

  it('keeps the coordinator chat and its workspace, and none for a terminal coordinator', () => {
    const chat = setup({
      dispatch: dispatch({ creator_pane_key: null, creator_orca_session_id: 'orca-chat' }),
      chat: { 'orca-chat': 'chat-provider-id' },
      workspace: { 'orca-chat': 'folder:bot-home' }
    })
    chat.recorder.observe(workerEvent)
    expect(chat.record.mock.calls[0][0]).toMatchObject({
      parentOrcaSessionId: 'orca-chat',
      parentWorkspaceId: 'folder:bot-home'
    })
    const terminal = setup({ dispatch: dispatch() })
    terminal.recorder.observe(workerEvent)
    expect(terminal.record.mock.calls[0][0]).not.toHaveProperty('parentOrcaSessionId')
    // A chat that no longer resolves falls back to its pane, which names no chat.
    const fallback = setup({
      dispatch: dispatch({ creator_orca_session_id: 'orca-gone' }),
      workspace: { 'orca-gone': 'folder:x' }
    })
    fallback.recorder.observe(workerEvent)
    expect(fallback.record.mock.calls[0][0]).not.toHaveProperty('parentOrcaSessionId')
  })

  it('records nothing for replays, panes without a dispatch, or an unresolved parent', () => {
    const replay = setup({ dispatch: dispatch() })
    replay.recorder.observe({ ...workerEvent, isReplay: true })
    const none = setup({ dispatch: undefined })
    none.recorder.observe(workerEvent)
    const unresolved = setup({ dispatch: dispatch({ creator_pane_key: 'x:y' }) })
    unresolved.recorder.observe(workerEvent)
    expect([replay, none, unresolved].map((s) => s.record.mock.calls.length)).toEqual([0, 0, 0])
  })
})

describe('worker workspace on a recorded dispatch', () => {
  it('keeps the workspace the worker ran in, in its bare form', () => {
    const { recorder, record } = setup({
      dispatch: dispatch(),
      childWorkspace: () => 'worktree:repo::/w/orca'
    })
    recorder.observe(workerEvent)
    expect(record.mock.calls[0][0]).toMatchObject({ childWorkspaceId: 'repo::/w/orca' })
  })

  it('keeps a folder workspace as it is, and records without one when nothing places the worker', () => {
    const folder = setup({ dispatch: dispatch(), childWorkspace: () => 'folder:star-login' })
    folder.recorder.observe(workerEvent)
    expect(folder.record.mock.calls[0][0].childWorkspaceId).toBe('folder:star-login')
    const nowhere = setup({ dispatch: dispatch(), childWorkspace: () => null })
    nowhere.recorder.observe(workerEvent)
    expect(nowhere.record.mock.calls[0][0]).not.toHaveProperty('childWorkspaceId')
  })

  it('still records the dispatch when the workspace lookup fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { recorder, record } = setup({
      dispatch: dispatch(),
      childWorkspace: () => {
        throw new Error('no catalog')
      }
    })
    recorder.observe(workerEvent)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record.mock.calls[0][0]).not.toHaveProperty('childWorkspaceId')
  })
})

describe('SessionRelationStore', () => {
  it('persists a dispatch once and reloads it after a restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'relations-'))
    const relation = {
      parent: { agent: 'claude', sessionId: 'p' },
      child: { agent: 'codex', sessionId: 'c' },
      dispatchId: 'd',
      recordedAt: 5
    }
    const first = new SessionRelationStore(dir)
    expect(await first.record(relation)).toBe(true)
    expect(await first.record({ ...relation, recordedAt: 9 })).toBe(false)
    expect(await first.record({ ...relation, dispatchId: 'd2', recordedAt: 9 })).toBe(true)
    expect(
      JSON.parse(await readFile(join(dir, 'session-relations.json'), 'utf8')).relations
    ).toHaveLength(2)
    expect(await new SessionRelationStore(dir).list()).toEqual([
      relation,
      { ...relation, dispatchId: 'd2', recordedAt: 9 }
    ])
  })
})
