import { beforeEach, describe, expect, it } from 'vitest'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import {
  MAX_DRAWER_TABS,
  activateDrawerTab,
  beginTabLoad,
  closeDrawerPanel,
  discardTabDraft,
  finishTabLoad,
  getDrawerState,
  isFileDirtyInEditor,
  markTabSaved,
  onBoardLeave,
  openDrawerTab,
  removeDrawerTabs,
  resetDrawerStateForTest,
  setTabDraft,
  showDrawerPanel
} from './orchestration-board-review-file-drawer-store'

function ws(key: string): BoardWorkspaceInfo {
  return { key, name: key, projectName: null, path: `/w/${key}`, comment: '', archived: false }
}

function open(file: string, workspace = 'a', line: number | null = 1) {
  const result = openDrawerTab({
    workspace: ws(workspace),
    location: { text: `${file}:${line}`, path: file, line },
    filePath: `/w/${workspace}/${file}`
  })
  if (!result.ok) {
    return result
  }
  const seq = beginTabLoad(result.id, true)
  finishTabLoad(result.id, seq, { status: 'ready', content: 'base', signature: 's' })
  return result
}

function id(file: string, workspace = 'a'): string {
  return `${workspace}\u0000/w/${workspace}/${file}`
}

beforeEach(() => resetDrawerStateForTest())

describe('opening tabs', () => {
  it('re-opening a file switches to its tab, jumps to the new line and never duplicates it', () => {
    open('A.ts', 'a', 5)
    open('B.ts')
    const again = open('A.ts', 'a', 9)
    const state = getDrawerState()
    expect(again).toMatchObject({ ok: true, created: false })
    expect(state.tabs).toHaveLength(2)
    expect(state.activeId).toBe(id('A.ts'))
    const tab = state.tabs[0]
    expect(tab.location.line).toBe(9)
    expect(tab.revealNonce).toBe(1)
  })

  it('treats the same file in two workspaces as two tabs', () => {
    open('A.ts', 'a')
    open('A.ts', 'b')
    expect(getDrawerState().tabs).toHaveLength(2)
  })

  it('opens an unresolvable path as a tab that explains itself', () => {
    openDrawerTab({
      workspace: ws('a'),
      location: { text: 'X.ts:1', path: 'X.ts', line: 1 },
      filePath: null
    })
    expect(getDrawerState().tabs[0].content).toEqual({ status: 'not-found', reason: 'no-file' })
  })
})

describe('closing tabs', () => {
  it('hands the active tab to its right neighbour, else the left, else closes the drawer', () => {
    open('A.ts')
    open('B.ts')
    open('C.ts')
    activateDrawerTab(id('B.ts'))
    removeDrawerTabs([id('B.ts')])
    expect(getDrawerState().activeId).toBe(id('C.ts'))
    removeDrawerTabs([id('C.ts')])
    expect(getDrawerState().activeId).toBe(id('A.ts'))
    removeDrawerTabs([id('A.ts')])
    expect(getDrawerState()).toMatchObject({ open: false, activeId: null, tabs: [] })
  })

  it('keeps the tabs when only the panel closes, and shows them again', () => {
    open('A.ts')
    closeDrawerPanel()
    expect(getDrawerState()).toMatchObject({ open: false })
    expect(getDrawerState().tabs).toHaveLength(1)
    showDrawerPanel()
    expect(getDrawerState().open).toBe(true)
  })
})

describe('unsaved state', () => {
  it('is tracked per tab and cleared when the text matches disk again', () => {
    open('A.ts')
    open('B.ts')
    setTabDraft(id('A.ts'), 'edited')
    expect(getDrawerState().tabs.map((tab) => tab.draft)).toEqual(['edited', null])
    setTabDraft(id('A.ts'), 'base')
    expect(getDrawerState().tabs[0].draft).toBeNull()
  })

  it('a save clears the mark, but not for typing that continued during the write', () => {
    open('A.ts')
    setTabDraft(id('A.ts'), 'one')
    setTabDraft(id('A.ts'), 'one two')
    markTabSaved(id('A.ts'), 'one', 's2')
    const tab = getDrawerState().tabs[0]
    expect(tab.draft).toBe('one two')
    expect(tab.content).toMatchObject({ content: 'one', signature: 's2' })
    markTabSaved(id('A.ts'), 'one two', 's3')
    expect(getDrawerState().tabs[0].draft).toBeNull()
  })

  it('discarding reloads the model; a reload never overwrites live edits', () => {
    open('A.ts')
    setTabDraft(id('A.ts'), 'edited')
    const seq = beginTabLoad(id('A.ts'), false)
    finishTabLoad(id('A.ts'), seq, { status: 'deleted' })
    expect(getDrawerState().tabs[0].draft).toBe('edited')
    const rev = getDrawerState().tabs[0].contentRev
    discardTabDraft(id('A.ts'))
    expect(getDrawerState().tabs[0]).toMatchObject({ draft: null, contentRev: rev + 1 })
  })

  it('keeps the old baseline of an edited tab when a refresh lands, so saving still detects the change', () => {
    open('A.ts')
    const seq = beginTabLoad(id('A.ts'), false)
    setTabDraft(id('A.ts'), 'typed meanwhile')
    finishTabLoad(id('A.ts'), seq, { status: 'ready', content: 'theirs', signature: 'new' })
    const tab = getDrawerState().tabs[0]
    expect(tab.draft).toBe('typed meanwhile')
    expect(tab.content).toMatchObject({ content: 'base', signature: 's' })
  })

  it('ignores a stale load', () => {
    open('A.ts')
    const stale = beginTabLoad(id('A.ts'), false)
    const fresh = beginTabLoad(id('A.ts'), false)
    finishTabLoad(id('A.ts'), fresh, { status: 'ready', content: 'new', signature: 'n' })
    finishTabLoad(id('A.ts'), stale, { status: 'ready', content: 'old', signature: 'o' })
    expect(getDrawerState().tabs[0].content).toMatchObject({ content: 'new' })
  })
})

describe('tab limit', () => {
  it('evicts the longest-unseen clean tab for the 11th file', () => {
    for (let i = 0; i < MAX_DRAWER_TABS; i += 1) {
      open(`F${i}.ts`)
    }
    setTabDraft(id('F0.ts'), 'dirty')
    activateDrawerTab(id('F1.ts'))
    const result = open('Extra.ts')
    expect(result.ok).toBe(true)
    const ids = getDrawerState().tabs.map((tab) => tab.id)
    expect(ids).toHaveLength(MAX_DRAWER_TABS)
    expect(ids).toContain(id('F0.ts'))
    expect(ids).not.toContain(id('F2.ts'))
    expect(ids).toContain(id('Extra.ts'))
  })

  it('refuses to open when every tab has unsaved edits', () => {
    for (let i = 0; i < MAX_DRAWER_TABS; i += 1) {
      open(`F${i}.ts`)
      setTabDraft(id(`F${i}.ts`), 'dirty')
    }
    expect(open('Extra.ts')).toEqual({ ok: false, reason: 'all-dirty' })
    expect(getDrawerState().tabs).toHaveLength(MAX_DRAWER_TABS)
  })
})

describe('leaving the board', () => {
  it('keeps a dirty drawer open for the way back and closes a clean one', () => {
    open('A.ts')
    setTabDraft(id('A.ts'), 'edited')
    expect(onBoardLeave()).toEqual({ dirtyCount: 1 })
    expect(getDrawerState().open).toBe(true)
    discardTabDraft(id('A.ts'))
    expect(onBoardLeave()).toEqual({ dirtyCount: 0 })
    expect(getDrawerState().open).toBe(false)
    expect(getDrawerState().tabs).toHaveLength(1)
  })
})

describe('editor-dirty read-only rule', () => {
  it('matches only a dirty editing tab of the same file', () => {
    const files = [
      { filePath: '/w/a/A.ts', isDirty: true, mode: 'edit' },
      { filePath: '/w/a/B.ts', isDirty: false, mode: 'edit' },
      { filePath: '/w/a/C.ts', isDirty: true, mode: 'diff' }
    ]
    expect(isFileDirtyInEditor(files, '/w/a/A.ts')).toBe(true)
    expect(isFileDirtyInEditor(files, '/w/a/B.ts')).toBe(false)
    expect(isFileDirtyInEditor(files, '/w/a/C.ts')).toBe(false)
    expect(isFileDirtyInEditor(files, null)).toBe(false)
  })
})
