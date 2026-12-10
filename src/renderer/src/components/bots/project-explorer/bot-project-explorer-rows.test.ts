import { describe, expect, it } from 'vitest'
import {
  buildBotProjectExplorerRows,
  visibleOpenBotProjectFolders,
  type BotProjectExplorerEntryRow
} from './bot-project-explorer-rows'
import type { BotProjectExplorerListing } from './use-bot-project-explorer-listings'

const ROOT = '/w/chen'
const roots = [{ path: ROOT, label: 'Chen', isGit: false }]
const members = [...roots, { path: `${ROOT}/orca`, label: 'orca', isGit: true }]

function loaded(names: string[]): BotProjectExplorerListing {
  return {
    state: 'loaded',
    entries: names.map((name) => ({ name, isDirectory: !name.includes('.'), isSymlink: false }))
  }
}

function entryRows(
  rows: ReturnType<typeof buildBotProjectExplorerRows>
): BotProjectExplorerEntryRow[] {
  return rows.filter((row): row is BotProjectExplorerEntryRow => row.kind === 'entry')
}

describe('buildBotProjectExplorerRows', () => {
  it('lists the root, its folders and files, and marks registered git members', () => {
    const rows = buildBotProjectExplorerRows(roots, members, new Set([ROOT]), {
      [ROOT]: loaded(['demo', 'orca', 'CLAUDE.md'])
    })
    expect(
      entryRows(rows).map((row) => [row.name, row.depth, row.isDirectory, row.isGit, row.open])
    ).toEqual([
      ['Chen', 0, true, false, true],
      ['demo', 1, true, false, false],
      ['orca', 1, true, true, false],
      ['CLAUDE.md', 1, false, false, false]
    ])
    expect(entryRows(rows)[2].path).toBe(`${ROOT}/orca`)
  })

  it('shows an open folder as loading, failed or empty', () => {
    const rows = buildBotProjectExplorerRows(
      roots,
      members,
      new Set([ROOT, `${ROOT}/demo`, `${ROOT}/orca`, `${ROOT}/empty`]),
      {
        [ROOT]: loaded(['demo', 'empty', 'orca']),
        [`${ROOT}/demo`]: { state: 'failed', error: 'EACCES' },
        [`${ROOT}/empty`]: loaded([])
      }
    )
    const byName = Object.fromEntries(entryRows(rows).map((row) => [row.name, row]))
    expect(byName.demo).toMatchObject({ open: true, loading: false, error: 'EACCES' })
    expect(byName.orca).toMatchObject({ open: true, loading: true, error: null })
    expect(rows.some((row) => row.kind === 'empty')).toBe(true)
  })

  it('sums up a folder past the listing limit', () => {
    const rows = buildBotProjectExplorerRows(
      roots,
      members,
      new Set([ROOT]),
      { [ROOT]: loaded(['a.txt', 'b.txt', 'c.txt', 'd.txt']) },
      2
    )
    expect(entryRows(rows).map((row) => row.name)).toEqual(['Chen', 'a.txt', 'b.txt'])
    expect(rows.at(-1)).toMatchObject({ kind: 'more', count: 2, depth: 1 })
  })
})

describe('visibleOpenBotProjectFolders', () => {
  it('keeps only open folders whose parents are open and listed', () => {
    const listings = { [ROOT]: loaded(['demo', 'orca']) }
    expect(
      visibleOpenBotProjectFolders(
        roots,
        new Set([ROOT, `${ROOT}/orca`, `${ROOT}/demo/x`]),
        listings
      )
    ).toEqual([ROOT, `${ROOT}/orca`])
    expect(visibleOpenBotProjectFolders(roots, new Set([`${ROOT}/orca`]), listings)).toEqual([])
  })
})
