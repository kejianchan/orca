import { describe, expect, it } from 'vitest'
import {
  botProjectExplorerPathChain,
  botProjectExplorerRelativePath,
  buildBotProjectExplorerLayout,
  findBotProjectExplorerRoot
} from './bot-project-explorer-roots'

const CHEN = '/Users/me/workspace/chen'

const repos = [
  { id: 'chen-repo', path: CHEN, displayName: 'Chen', kind: 'folder' as const },
  {
    id: 'remote-repo',
    path: '/srv/remote',
    displayName: 'Remote',
    kind: 'git' as const,
    connectionId: 'ssh-1'
  }
]

const chenProject = {
  displayName: 'Chen',
  sourceRepoIds: ['chen-repo'],
  members: [
    { id: 'm-root', displayName: 'Chen', kind: 'folder' as const, repoId: 'chen-repo' },
    {
      id: 'm-studio',
      displayName: 'my-studio-one',
      kind: 'git' as const,
      sourcePath: `${CHEN}/my-studio-one`,
      sourceHostId: 'local' as const
    },
    {
      id: 'm-orca',
      displayName: 'orca',
      kind: 'git' as const,
      sourcePath: `${CHEN}/orca`,
      sourceHostId: 'local' as const
    },
    {
      id: 'm-h5',
      displayName: 'pro_customer_h5',
      kind: 'git' as const,
      sourcePath: `${CHEN}/demo/starthing/pro_customer_h5`,
      sourceHostId: 'local' as const
    }
  ]
}

describe('buildBotProjectExplorerLayout', () => {
  it('roots the tree at the Project folder and keeps nested repos as git-marked members', () => {
    const layout = buildBotProjectExplorerLayout(chenProject, repos)
    expect(layout.roots.map((root) => root.path)).toEqual([CHEN])
    expect(layout.roots[0]).toMatchObject({ label: 'Chen', isGit: false })
    expect(layout.members.filter((member) => member.isGit).map((member) => member.path)).toEqual([
      `${CHEN}/my-studio-one`,
      `${CHEN}/orca`,
      `${CHEN}/demo/starthing/pro_customer_h5`
    ])
    expect(layout.hasRemoteMembers).toBe(false)
  })

  it('lists unrelated members as separate roots and skips members on other hosts', () => {
    const layout = buildBotProjectExplorerLayout(
      {
        displayName: 'Mixed',
        sourceRepoIds: [],
        members: [
          { id: 'a', displayName: 'a', kind: 'git', sourcePath: '/x/a' },
          { id: 'b', displayName: 'b', kind: 'folder', sourcePath: '/y/b' },
          { id: 'r', displayName: 'Remote', kind: 'git', repoId: 'remote-repo' },
          { id: 's', displayName: 'ssh', kind: 'git', sourcePath: '/z', sourceHostId: 'ssh:box' }
        ]
      },
      repos
    )
    expect(layout.roots.map((root) => root.path)).toEqual(['/x/a', '/y/b'])
    expect(layout.roots[0].isGit).toBe(true)
    expect(layout.hasRemoteMembers).toBe(true)
  })

  it('falls back to the source repos of a Project without members', () => {
    const layout = buildBotProjectExplorerLayout(
      { displayName: 'Chen', sourceRepoIds: ['chen-repo'], members: [] },
      repos
    )
    expect(layout.roots).toEqual([{ path: CHEN, label: 'Chen', isGit: false }])
  })
})

describe('Project explorer paths', () => {
  it('finds the root holding a folder and every folder down to it', () => {
    const { roots } = buildBotProjectExplorerLayout(chenProject, repos)
    const target = `${CHEN}/demo/starthing/pro_customer_h5`
    expect(findBotProjectExplorerRoot(roots, target)?.path).toBe(CHEN)
    expect(botProjectExplorerPathChain(CHEN, target)).toEqual([
      CHEN,
      `${CHEN}/demo`,
      `${CHEN}/demo/starthing`,
      target
    ])
    expect(botProjectExplorerPathChain(CHEN, CHEN)).toEqual([CHEN])
    expect(botProjectExplorerPathChain(CHEN, '/elsewhere')).toEqual([])
    expect(findBotProjectExplorerRoot(roots, '/elsewhere')).toBeNull()
  })

  it('names a row relative to its root, and the root by its full path', () => {
    expect(botProjectExplorerRelativePath(CHEN, `${CHEN}/orca/README.md`)).toBe('orca/README.md')
    expect(botProjectExplorerRelativePath(CHEN, CHEN)).toBe(CHEN)
  })
})
