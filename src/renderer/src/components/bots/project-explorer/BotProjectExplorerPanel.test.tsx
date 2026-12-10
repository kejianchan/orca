// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import { useBotProjectExplorerStore } from './bot-project-explorer-store'
import { BOT_PROJECT_EXPLORER_TAB, openBotProjectExplorerAt } from './bot-project-explorer-open'

const ROOT = '/w/chen'
const tree: Record<string, string[]> = {
  [ROOT]: ['demo', 'orca', 'CLAUDE.md'],
  [`${ROOT}/demo`]: ['starthing'],
  [`${ROOT}/demo/starthing`]: ['pro_customer_h5'],
  [`${ROOT}/demo/starthing/pro_customer_h5`]: ['package.json'],
  [`${ROOT}/orca`]: ['src', 'README.md']
}

const reads = vi.hoisted((): { paths: string[] } => ({ paths: [] }))
vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({
  readRuntimeDirectory: async (_context: unknown, dirPath: string): Promise<DirEntry[]> => {
    reads.paths.push(dirPath)
    return (tree[dirPath] ?? []).map((name) => ({
      name,
      isDirectory: !name.includes('.'),
      isSymlink: false
    }))
  }
}))

import { BotProjectExplorer } from './BotProjectExplorerPanel'

const openFile = vi.fn(() => 'file-id')
const setRightSidebarTab = vi.fn()

beforeEach(() => {
  useAppStore.setState({
    projects: [
      {
        id: 'p1',
        displayName: 'Chen',
        badgeColor: '#737373',
        kind: 'folder',
        sourceRepoIds: ['chen-repo'],
        createdAt: 0,
        updatedAt: 0,
        members: [
          { id: 'm0', displayName: 'Chen', kind: 'folder', repoId: 'chen-repo' },
          { id: 'm1', displayName: 'orca', kind: 'git', sourcePath: `${ROOT}/orca` },
          {
            id: 'm2',
            displayName: 'pro_customer_h5',
            kind: 'git',
            sourcePath: `${ROOT}/demo/starthing/pro_customer_h5`
          }
        ]
      }
    ],
    repos: [
      {
        id: 'chen-repo',
        path: ROOT,
        displayName: 'Chen',
        badgeColor: '#737373',
        addedAt: 0,
        kind: 'folder'
      }
    ],
    openFile,
    setRightSidebarTab
  })
})

afterEach(() => {
  cleanup()
  reads.paths.length = 0
  openFile.mockClear()
  setRightSidebarTab.mockClear()
  useBotProjectExplorerStore.setState({ expandedByBot: {}, selectedByBot: {}, revealByBot: {} })
})

async function mount(): Promise<void> {
  await act(async () => {
    render(
      <BotProjectExplorer
        bot={{ id: 'bot-1', projectId: 'p1', hostId: 'local' }}
        workspaceId="folder:bot-home"
      />
    )
  })
}

function row(name: string): HTMLElement {
  const match = screen
    .getAllByRole('treeitem')
    .find((element) => element.textContent?.trim() === name)
  if (!match) {
    throw new Error(`no row ${name}`)
  }
  return match
}

describe('BotProjectExplorer', () => {
  it('opens at the Project root with its folders and files, marking registered git repos', async () => {
    await mount()
    expect(reads.paths).toEqual([ROOT])
    expect(screen.getAllByRole('treeitem').map((element) => element.textContent?.trim())).toEqual([
      'Chen',
      'demo',
      'orca',
      'CLAUDE.md'
    ])
    expect(row('orca').querySelector('[aria-label="Git repository"]')).not.toBeNull()
    expect(row('demo').querySelector('[aria-label="Git repository"]')).toBeNull()
  })

  it('reads a folder when it is opened and closes it again', async () => {
    await mount()
    await act(async () => fireEvent.click(row('orca')))
    expect(reads.paths).toContain(`${ROOT}/orca`)
    expect(row('orca').getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('README.md')).toBeTruthy()
    await act(async () => fireEvent.click(row('orca')))
    expect(screen.queryByText('README.md')).toBeNull()
  })

  it('opens a file as a preview tab of the bot page, as the Files tab does', async () => {
    await mount()
    await act(async () => fireEvent.click(row('CLAUDE.md')))
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: `${ROOT}/CLAUDE.md`,
        relativePath: `${ROOT}/CLAUDE.md`,
        worktreeId: 'folder:bot-home',
        mode: 'edit'
      }),
      expect.objectContaining({ preview: true })
    )
  })

  it('lists nothing for a bot that runs on another host', async () => {
    await act(async () => {
      render(
        <BotProjectExplorer
          bot={{ id: 'bot-2', projectId: 'p1', hostId: 'runtime:server-1' }}
          workspaceId="folder:bot-home"
        />
      )
    })
    expect(reads.paths).toEqual([])
    expect(screen.queryAllByRole('treeitem')).toEqual([])
    expect(screen.getByText(/runs on another host/)).toBeTruthy()
  })

  it('switches to the tab and opens down to a folder asked for from the Project section', async () => {
    const target = `${ROOT}/demo/starthing/pro_customer_h5`
    openBotProjectExplorerAt('bot-1', target)
    expect(setRightSidebarTab).toHaveBeenCalledWith(BOT_PROJECT_EXPLORER_TAB)
    await mount()
    expect(reads.paths).toEqual(
      expect.arrayContaining([ROOT, `${ROOT}/demo`, `${ROOT}/demo/starthing`, target])
    )
    const revealed = row('pro_customer_h5')
    expect(revealed.getAttribute('aria-selected')).toBe('true')
    expect(revealed.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('package.json')).toBeTruthy()
    expect(useBotProjectExplorerStore.getState().revealByBot['bot-1']).toBeNull()
  })
})
