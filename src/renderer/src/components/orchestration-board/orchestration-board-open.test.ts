import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { BoardNode } from './orchestration-board-model'

/** The slice of the app store the chat-open watch and the board open read. */
type StoreState = {
  activeView: string
  activeWorkspaceKey: string | null
  activeWorktreeId: string | null
  activeWorkspaceExecutionHostId: string | null
  activePendingCreationId: string | null
  setActiveView: (view: string) => void
}
type StoreListener = (state: StoreState, previous: StoreState) => void

const mocks = vi.hoisted(() => {
  const listeners = new Set<StoreListener>()
  const state: StoreState = {
    activeView: '',
    activeWorkspaceKey: null,
    activeWorktreeId: null,
    activeWorkspaceExecutionHostId: null,
    activePendingCreationId: null,
    setActiveView: () => {}
  }
  const write = (change: () => void): void => {
    const previous = { ...state }
    change()
    listeners.forEach((listener) => listener(state, previous))
  }
  const reset = (): void => {
    listeners.clear()
    Object.assign(state, {
      // The user opened the board from the bot's Home chat.
      activeView: 'orchestrationBoard',
      activeWorkspaceKey: 'folder:bot-home',
      activeWorktreeId: 'folder:bot-home',
      activeWorkspaceExecutionHostId: null,
      activePendingCreationId: null,
      setActiveView: (view: string) =>
        write(() => {
          state.activeView = view
        })
    })
  }
  reset()
  return { state, listeners, reset }
})

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => mocks.state,
    subscribe: (listener: StoreListener) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    }
  }
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => mocks.state,
    subscribe: (listener: StoreListener) => {
      mocks.listeners.add(listener)
      return () => mocks.listeners.delete(listener)
    }
  }
}))

import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import {
  boardNodeOpenable,
  openBoardNode,
  type BoardNodeOpenDeps
} from './orchestration-board-open'

function session(
  sessionId: string,
  structuredSession?: { sessionId: string; workspaceId: string }
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board open reads only these fields.
  return {
    id: `row-${sessionId}`,
    sessionId,
    title: `title ${sessionId}`,
    agent: 'claude',
    ...(structuredSession ? { structuredSession } : {})
  } as AiVaultSession
}

function node(overrides: Partial<BoardNode>): BoardNode {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board open reads only these fields.
  return {
    id: 'provider-1',
    agent: 'claude',
    session: null,
    dispatchId: null,
    ...overrides
  } as BoardNode
}

const WORKER_CHAT = { sessionId: 'orca-worker', workspaceId: 'repo::/work/chen' }
const HOME_CHAT = { sessionId: 'orca-home', workspaceId: 'folder:bot-home' }

/**
 * An open as the desktop runs it: it watches for navigation, then settles a microtask later only if the user did not
 * move meanwhile (a view change counts as moving). Records what it opened.
 */
function inFlightOpen(opened: string[], key: string) {
  return (): void => {
    const intent = watchChatOpenIntent(key)
    void Promise.resolve().then(() => {
      opened.push(intent.moved() ? 'superseded' : key)
      intent.stop()
    })
  }
}

function deps(opened: string[], overrides: Partial<BoardNodeOpenDeps> = {}): BoardNodeOpenDeps {
  return {
    openWorker: vi.fn((worker) => inFlightOpen(opened, `worker:${worker.dispatchId}`)()),
    openChat: vi.fn((row) => inFlightOpen(opened, `chat:${row.structuredSession?.sessionId}`)()),
    cliResumeWorkspace: vi.fn(() => 'repo::/work/chen'),
    resumeCli: vi.fn(),
    blocked: vi.fn(),
    ...overrides
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('openBoardNode', () => {
  beforeEach(() => mocks.reset())

  it('opens a worker by its Dispatch from the board view, and the open is not superseded', async () => {
    const opened: string[] = []
    const d = deps(opened)
    openBoardNode(node({ dispatchId: 'ctx_1', session: session('provider-1', WORKER_CHAT) }), d)
    await settle()
    expect(opened).toEqual(['worker:ctx_1'])
    expect(d.openWorker).toHaveBeenCalledWith({
      dispatchId: 'ctx_1',
      title: 'title provider-1',
      worktreeId: WORKER_CHAT.workspaceId,
      // The Dispatch lookup follows the worker's own /clear to its current conversation.
      chatSessionId: null,
      host: 'local'
    })
    // The board never flips the view itself; the open reveals the worker's workspace.
    expect(mocks.state.activeView).toBe('orchestrationBoard')
    expect(d.openChat).not.toHaveBeenCalled()
  })

  it('opens a worker Session History no longer lists, by its Dispatch', async () => {
    const opened: string[] = []
    const worker = node({ dispatchId: 'ctx_2', session: null })
    expect(boardNodeOpenable(worker)).toBe(true)
    openBoardNode(worker, deps(opened))
    await settle()
    expect(opened).toEqual(['worker:ctx_2'])
  })

  it('opens a main chat in its own tab without superseding it', async () => {
    const opened: string[] = []
    const d = deps(opened)
    openBoardNode(node({ session: session('provider-home', HOME_CHAT) }), d)
    await settle()
    expect(opened).toEqual(['chat:orca-home'])
    expect(mocks.state.activeView).toBe('orchestrationBoard')
    expect(d.openWorker).not.toHaveBeenCalled()
  })

  it('leaves the board before resuming a terminal CLI main session in its workspace', () => {
    const d = deps([])
    openBoardNode(node({ session: session('provider-cli') }), d)
    expect(mocks.state.activeView).toBe('terminal')
    expect(d.resumeCli).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'provider-cli' }),
      'repo::/work/chen'
    )
  })

  it('says so when a terminal CLI main session has no workspace to resume in', () => {
    const d = deps([], { cliResumeWorkspace: vi.fn(() => null) })
    openBoardNode(node({ session: session('provider-cli') }), d)
    expect(d.blocked).toHaveBeenCalledOnce()
    expect(d.resumeCli).not.toHaveBeenCalled()
    expect(mocks.state.activeView).toBe('orchestrationBoard')
  })

  it('has nothing to open for a main session without a Session History row', () => {
    expect(boardNodeOpenable(node({ session: null, dispatchId: null }))).toBe(false)
  })

  // The bug this guards: a view switch made right after starting the open cancelled it, so the bot's Home showed.
  it('shows that a synchronous view switch after starting an open supersedes it', async () => {
    const opened: string[] = []
    inFlightOpen(opened, 'chat:orca-worker')()
    mocks.state.setActiveView('terminal')
    await settle()
    expect(opened).toEqual(['superseded'])
  })
})
