// Module-level state of the review file drawer. It lives outside the board page so tabs and drafts
// survive leaving the board (the page unmounts on view switch) and both checklist entry points share one drawer.
import { useSyncExternalStore } from 'react'
import type { editor } from 'monaco-editor'
import type { ReviewLocation } from '../../../../shared/session-relations/review-checklist'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'

export const MAX_DRAWER_TABS = 10

export type DrawerTabContent =
  | { status: 'loading' }
  | { status: 'ready'; content: string; signature: string }
  | { status: 'binary' }
  | { status: 'too-large'; size: number }
  /** The path resolved to no file: the workspace has no folder, or no such file. */
  | { status: 'not-found'; reason: 'no-workspace' | 'no-file' }
  /** The file existed when the tab opened and is gone now. */
  | { status: 'deleted' }
  | { status: 'error'; message: string }

export type DrawerTab = {
  id: string
  workspace: BoardWorkspaceInfo
  location: ReviewLocation
  /** Null when the path could not be resolved to a file. */
  filePath: string | null
  content: DrawerTabContent
  /** Text being edited; null while it equals what is on disk. */
  draft: string | null
  /** Bumped whenever the text is replaced from outside the editor, so the model reloads. */
  contentRev: number
  /** Bumped on every open request so a repeat click jumps to its line again. */
  revealNonce: number
  /** Stale-load guard: only the newest load may land. */
  loadSeq: number
  lastViewedSeq: number
  viewState: editor.ICodeEditorViewState | null
}

export type DrawerConflict = { tabId: string; kind: 'changed' | 'missing' }

export type DrawerState = {
  open: boolean
  tabs: readonly DrawerTab[]
  activeId: string | null
  conflict: DrawerConflict | null
}

const INITIAL: DrawerState = { open: false, tabs: [], activeId: null, conflict: null }

let state: DrawerState = INITIAL
let viewSeq = 0
const listeners = new Set<() => void>()

function setState(next: DrawerState): void {
  if (next === state) {
    return
  }
  state = next
  listeners.forEach((listener) => listener())
}

export function getDrawerState(): DrawerState {
  return state
}

export function subscribeDrawer(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDrawerState(): DrawerState {
  return useSyncExternalStore(subscribeDrawer, getDrawerState)
}

export function resetDrawerStateForTest(): void {
  state = INITIAL
  viewSeq = 0
}

export function drawerTabId(workspaceKey: string, filePath: string | null, path: string): string {
  return `${workspaceKey}\u0000${filePath ?? `unresolved:${path}`}`
}

export function isTabDirty(tab: DrawerTab): boolean {
  return tab.draft !== null
}

export function dirtyTabs(tabs: readonly DrawerTab[]): DrawerTab[] {
  return tabs.filter(isTabDirty)
}

export function tabText(tab: DrawerTab): string | null {
  return tab.content.status === 'ready' ? (tab.draft ?? tab.content.content) : null
}

/** Whether the main editor holds unsaved edits of this file; the drawer then stays read-only (E2). */
export function isFileDirtyInEditor(
  openFiles: readonly { filePath: string; isDirty: boolean; mode?: string }[],
  filePath: string | null
): boolean {
  if (!filePath) {
    return false
  }
  const normalized = filePath.replace(/\\/g, '/')
  return openFiles.some(
    (file) =>
      file.isDirty &&
      (file.mode === undefined || file.mode === 'edit') &&
      file.filePath.replace(/\\/g, '/') === normalized
  )
}

function mapTab(
  id: string,
  update: (tab: DrawerTab) => DrawerTab,
  base: DrawerState = state
): DrawerState {
  let changed = false
  const tabs = base.tabs.map((tab) => {
    if (tab.id !== id) {
      return tab
    }
    changed = true
    return update(tab)
  })
  return changed ? { ...base, tabs } : base
}

export type OpenTabInput = {
  workspace: BoardWorkspaceInfo
  location: ReviewLocation
  filePath: string | null
  /** True when the workspace has no folder to resolve against. */
  noWorkspace?: boolean
}

export type OpenTabResult =
  | { ok: true; id: string; created: boolean }
  | { ok: false; reason: 'all-dirty' }

/** Opens or re-targets a tab, evicting the longest-unseen clean tab at the cap (T1). */
export function openDrawerTab(input: OpenTabInput): OpenTabResult {
  const id = drawerTabId(input.workspace.key, input.filePath, input.location.path)
  const existing = state.tabs.find((tab) => tab.id === id)
  viewSeq += 1
  if (existing) {
    setState({
      ...mapTab(id, (tab) => ({
        ...tab,
        location: input.location,
        revealNonce: tab.revealNonce + 1,
        lastViewedSeq: viewSeq
      })),
      open: true,
      activeId: id
    })
    return { ok: true, id, created: false }
  }
  let tabs = state.tabs
  if (tabs.length >= MAX_DRAWER_TABS) {
    const victim = tabs
      .filter((tab) => !isTabDirty(tab))
      .reduce<DrawerTab | null>(
        (oldest, tab) => (oldest && oldest.lastViewedSeq <= tab.lastViewedSeq ? oldest : tab),
        null
      )
    if (!victim) {
      return { ok: false, reason: 'all-dirty' }
    }
    tabs = tabs.filter((tab) => tab.id !== victim.id)
  }
  const unresolved: DrawerTabContent | null = input.filePath
    ? null
    : { status: 'not-found', reason: input.noWorkspace ? 'no-workspace' : 'no-file' }
  const tab: DrawerTab = {
    id,
    workspace: input.workspace,
    location: input.location,
    filePath: input.filePath,
    content: unresolved ?? { status: 'loading' },
    draft: null,
    contentRev: 0,
    revealNonce: 0,
    loadSeq: 0,
    lastViewedSeq: viewSeq,
    viewState: null
  }
  setState({ ...state, open: true, tabs: [...tabs, tab], activeId: id })
  return { ok: true, id, created: true }
}

export function activateDrawerTab(id: string): void {
  if (!state.tabs.some((tab) => tab.id === id)) {
    return
  }
  viewSeq += 1
  const seq = viewSeq
  setState({
    ...mapTab(id, (tab) => ({ ...tab, lastViewedSeq: seq })),
    activeId: id
  })
}

/** Removes tabs; the active one hands over to its right neighbour, else its left, else the drawer closes. */
export function removeDrawerTabs(ids: readonly string[]): void {
  const drop = new Set(ids)
  const kept = state.tabs.filter((tab) => !drop.has(tab.id))
  if (kept.length === state.tabs.length) {
    return
  }
  let activeId = state.activeId
  if (activeId && drop.has(activeId)) {
    const at = state.tabs.findIndex((tab) => tab.id === activeId)
    const right = state.tabs.slice(at + 1).find((tab) => !drop.has(tab.id))
    const left = state.tabs
      .slice(0, at)
      .toReversed()
      .find((tab) => !drop.has(tab.id))
    activeId = (right ?? left)?.id ?? null
  }
  const conflict = state.conflict && drop.has(state.conflict.tabId) ? null : state.conflict
  setState({
    ...state,
    tabs: kept,
    activeId,
    conflict,
    open: kept.length > 0 ? state.open : false
  })
}

/** Closing keeps the tabs (T2); only the panel goes away. */
export function closeDrawerPanel(): void {
  setState({ ...state, open: false, conflict: null })
}

export function showDrawerPanel(): void {
  if (state.tabs.length > 0) {
    setState({ ...state, open: true })
  }
}

/** Starts a load and returns its sequence number for `finishTabLoad`. */
export function beginTabLoad(id: string, visible: boolean): number {
  const seq = (state.tabs.find((tab) => tab.id === id)?.loadSeq ?? 0) + 1
  setState(
    mapTab(id, (tab) => ({
      ...tab,
      loadSeq: seq,
      content: visible && tab.content.status !== 'ready' ? { status: 'loading' } : tab.content
    }))
  )
  return seq
}

/**
 * Lands a load result. A clean tab whose disk text is unchanged keeps its model (and undo stack); a tab the person has
 * edited since the load began is left alone.
 */
export function finishTabLoad(id: string, seq: number, content: DrawerTabContent): void {
  setState(
    mapTab(id, (tab) => {
      if (tab.loadSeq !== seq) {
        return tab
      }
      const prev = tab.content
      if (
        prev.status === 'ready' &&
        content.status === 'ready' &&
        prev.signature === content.signature
      ) {
        return tab
      }
      if (isTabDirty(tab)) {
        // Edits keep their old baseline so a save still detects that disk moved on.
        return tab
      }
      return { ...tab, content, draft: null, contentRev: tab.contentRev + 1 }
    })
  )
}

export function setTabDraft(id: string, text: string): void {
  setState(
    mapTab(id, (tab) => {
      if (tab.content.status !== 'ready') {
        return tab
      }
      const draft = text === tab.content.content ? null : text
      return draft === tab.draft ? tab : { ...tab, draft }
    })
  )
}

/** After a successful save the editor already shows `text`, so the model is not reloaded. */
export function markTabSaved(id: string, text: string, signature: string): void {
  setState(
    mapTab(id, (tab) => ({
      ...tab,
      content: { status: 'ready', content: text, signature },
      // Typing may have continued while the write was in flight.
      draft: tab.draft === text ? null : tab.draft
    }))
  )
}

/** Drops the edits; the editor shows the disk text again. */
export function discardTabDraft(id: string): void {
  setState(
    mapTab(id, (tab) =>
      tab.draft === null ? tab : { ...tab, draft: null, contentRev: tab.contentRev + 1 }
    )
  )
}

export function setTabViewState(id: string, viewState: editor.ICodeEditorViewState | null): void {
  // View state is bookkeeping: store it without notifying subscribers.
  const tab = state.tabs.find((candidate) => candidate.id === id)
  if (tab) {
    tab.viewState = viewState
  }
}

export function setDrawerConflict(conflict: DrawerConflict | null): void {
  setState({ ...state, conflict })
}

/** Leaving the board: dirty drawers stay open so they come back as they were (E3), clean ones close. */
export function onBoardLeave(): { dirtyCount: number } {
  const dirtyCount = dirtyTabs(state.tabs).length
  if (dirtyCount === 0 && state.open) {
    closeDrawerPanel()
  }
  return { dirtyCount }
}
