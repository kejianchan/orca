import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { buildOrchestrationBoard } from './orchestration-board-model'
import {
  boardWorkspaceKey,
  buildBoardWorkspaceCatalog,
  resolveBoardWorkspaces
} from './orchestration-board-workspace'

const NOW = Date.UTC(2026, 11, 14, 12)
const HOUR = 3_600_000

function worktree(repoId: string, path: string, extra: Partial<Worktree> = {}): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    id: `${repoId}::${path}`,
    repoId,
    path,
    hostId: LOCAL_EXECUTION_HOST_ID,
    displayName: '',
    comment: '',
    isArchived: false,
    ...extra
  } as Worktree
}

function folder(
  id: string,
  folderPath: string,
  extra: Partial<FolderWorkspace> = {}
): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    id,
    projectGroupId: 'group-1',
    name: '',
    folderPath,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    comment: '',
    isArchived: false,
    linkedTask: null,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    createdAt: 0,
    updatedAt: 0,
    ...extra
  } as FolderWorkspace
}

function session(sessionId: string, extra: Partial<AiVaultSession> = {}): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the board reads only these fields.
  return {
    id: `row-${sessionId}`,
    sessionId,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    title: sessionId,
    agent: 'claude',
    branch: null,
    cwd: null,
    filePath: `/history/${sessionId}.jsonl`,
    modifiedAt: new Date(NOW - HOUR).toISOString(),
    updatedAt: new Date(NOW - HOUR).toISOString(),
    ...extra
  } as AiVaultSession
}

const rel = (
  parent: string,
  child: string,
  extra: Partial<SessionRelationView> = {}
): SessionRelationView => ({
  parent: { agent: 'claude', sessionId: parent },
  child: { agent: 'claude', sessionId: child },
  dispatchId: `d-${child}`,
  recordedAt: NOW - HOUR,
  ...extra
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the catalog reads only id and displayName.
const repos = [{ id: 'repo-orca', displayName: 'orca' }] as Repo[]
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the catalog reads only id and name.
const groups = [{ id: 'group-1', name: 'Starthing' }] as ProjectGroup[]

describe('boardWorkspaceKey', () => {
  it('maps both workspace id forms onto one key', () => {
    expect(boardWorkspaceKey('repo::/w/orca')).toBe('worktree:repo::/w/orca')
    expect(boardWorkspaceKey('worktree:repo::/w/orca')).toBe('worktree:repo::/w/orca')
    expect(boardWorkspaceKey('folder:abc')).toBe('folder:abc')
    expect(boardWorkspaceKey(' ')).toBeNull()
    expect(boardWorkspaceKey(null)).toBeNull()
  })
})

describe('resolveBoardWorkspaces', () => {
  const catalog = buildBoardWorkspaceCatalog({
    worktrees: [
      worktree('repo-orca', '/w/orca', {
        displayName: 'orca',
        workspaceStatus: 'in-review',
        comment: 'ship friday'
      })
    ],
    folders: [
      folder('home', '/bots/orca-bot', { name: 'Orca bot home' }),
      folder('star', '/w/star', { name: 'star' }),
      folder('star-login', '/w/star/feat-login', {
        name: 'feat-login',
        workspaceStatus: 'todo'
      })
    ],
    repos,
    projectGroups: groups
  })

  it('places a chat by the workspace it names and a terminal worker by its directory', () => {
    const sessions = [
      session('main', {
        structuredSession: { sessionId: 'chat', workspaceId: 'folder:home' }
      }),
      session('in-orca', { cwd: '/w/orca/src' }),
      session('in-branch', { cwd: '/w/star/feat-login/api' }),
      session('chat-worker', {
        cwd: '/elsewhere',
        structuredSession: {
          sessionId: 'c2',
          workspaceId: 'repo-orca::/w/orca'
        }
      })
    ]
    const roots = buildOrchestrationBoard(
      [rel('main', 'in-orca'), rel('main', 'in-branch'), rel('main', 'chat-worker')],
      sessions,
      NOW
    )
    const placed = resolveBoardWorkspaces(roots, catalog)
    expect(placed.get('main')).toMatchObject({
      key: 'folder:home',
      label: 'Orca bot home'
    })
    expect(placed.get('in-orca')).toMatchObject({
      key: 'worktree:repo-orca::/w/orca',
      info: {
        name: 'orca',
        projectName: 'orca',
        comment: 'ship friday'
      }
    })
    // Orca's own workspace status is not part of the board's workspace info.
    expect(placed.get('in-orca')?.info).not.toHaveProperty('statusId')
    // The branch folder registered as its own workspace wins over the folder holding it.
    expect(placed.get('in-branch')).toMatchObject({
      key: 'folder:star-login',
      info: { name: 'feat-login', projectName: 'Starthing' }
    })
    expect(placed.get('chat-worker')?.key).toBe('worktree:repo-orca::/w/orca')
  })

  it('keeps a main session placed by its recorded chat workspace after Session History lost it', () => {
    const roots = buildOrchestrationBoard(
      [
        rel('gone', 'w', {
          parentOrcaSessionId: 'chat',
          parentWorkspaceId: 'folder:home'
        })
      ],
      [],
      NOW
    )
    expect(resolveBoardWorkspaces(roots, catalog).get('gone')?.key).toBe('folder:home')
  })

  it('reads a directory outside every workspace as unplaced, and a worker nothing places as absent', () => {
    const roots = buildOrchestrationBoard(
      [rel('main', 'outside'), rel('main', 'lost')],
      [session('main'), session('outside', { cwd: '/tmp/scratch' })],
      NOW
    )
    const placed = resolveBoardWorkspaces(roots, catalog)
    expect(placed.get('outside')).toEqual({
      key: null,
      label: 'tmp/scratch',
      path: '/tmp/scratch',
      info: null
    })
    expect(placed.has('lost')).toBe(false)
  })

  it('names a workspace that left the catalog by the path its id carries', () => {
    const roots = buildOrchestrationBoard(
      [rel('main', 'w')],
      [
        session('main'),
        session('w', {
          structuredSession: {
            sessionId: 'c',
            workspaceId: 'repo-x::/w/old-branch'
          }
        })
      ],
      NOW
    )
    expect(resolveBoardWorkspaces(roots, catalog).get('w')).toEqual({
      key: 'worktree:repo-x::/w/old-branch',
      label: 'old-branch',
      path: '/w/old-branch',
      info: null
    })
  })
  it('tells folders sharing a directory apart by record or pane, else shows only the directory', () => {
    const shared = buildBoardWorkspaceCatalog({
      worktrees: [],
      folders: [folder('one', '/w/shared'), folder('two', '/w/shared')],
      repos,
      projectGroups: groups
    })
    const roots = buildOrchestrationBoard(
      [
        rel('recorded', 'worker', { parentWorkspaceId: 'folder:two' }),
        rel('recorded', 'in-pane'),
        rel('recorded', 'unknown')
      ],
      ['recorded', 'worker', 'in-pane', 'unknown'].map((id) => session(id, { cwd: '/w/shared' })),
      NOW
    )
    const placed = resolveBoardWorkspaces(roots, shared, (entry) =>
      entry.sessionId === 'in-pane' ? 'folder:two' : null
    )
    expect(placed.get('recorded')?.key).toBe('folder:two')
    expect(placed.get('in-pane')?.key).toBe('folder:two')
    expect(placed.get('unknown')).toMatchObject({ key: null, path: '/w/shared' })
  })

  it('places a worker by the workspace its dispatch record kept before its chat or directory', () => {
    const roots = buildOrchestrationBoard(
      [
        rel('main', 'recorded', { childWorkspaceId: 'folder:star-login' }),
        rel('main', 'forgotten', { childWorkspaceId: 'repo-orca::/w/orca' })
      ],
      [
        session('main'),
        session('recorded', {
          cwd: '/w/orca',
          structuredSession: { sessionId: 'c', workspaceId: 'folder:home' }
        })
      ],
      NOW
    )
    const placed = resolveBoardWorkspaces(roots, catalog)
    expect(placed.get('recorded')?.key).toBe('folder:star-login')
    // Session History no longer lists it, yet the record still places it.
    expect(placed.get('forgotten')).toMatchObject({
      key: 'worktree:repo-orca::/w/orca',
      info: { name: 'orca' }
    })
  })
})
