// Drawer behaviours that touch disk or the app: opening a location, loading, saving, resolving conflicts.
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { ReviewLocation } from '../../../../shared/session-relations/review-checklist'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import { openReviewLocation, resolveReviewFile } from './orchestration-board-review-open'
import {
  activateDrawerTab,
  beginTabLoad,
  discardTabDraft,
  finishTabLoad,
  getDrawerState,
  isFileDirtyInEditor,
  markTabSaved,
  openDrawerTab,
  setDrawerConflict,
  type DrawerTab
} from './orchestration-board-review-file-drawer-store'
import {
  overwriteReviewFile,
  readReviewFile,
  saveReviewFile,
  type ReviewFileSaveResult
} from './orchestration-board-review-file-io'

export function drawerText(zhText: string, enText: string): string {
  return (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh') ? zhText : enText
}

function findTab(id: string): DrawerTab | undefined {
  return getDrawerState().tabs.find((tab) => tab.id === id)
}

/** Reads the tab's file. `silent` (a background refresh) keeps what is shown when the read merely fails. */
export async function loadDrawerTab(id: string, silent = false): Promise<void> {
  const tab = findTab(id)
  if (!tab?.filePath) {
    return
  }
  const seq = beginTabLoad(id, !silent)
  const content = await readReviewFile(tab.filePath)
  if (silent && content.status === 'error') {
    return
  }
  finishTabLoad(id, seq, content)
}

/** Picks up outside changes for a tab the person has not edited. */
export async function refreshCleanDrawerTab(id: string): Promise<void> {
  const tab = findTab(id)
  if (tab && tab.draft === null && tab.content.status !== 'loading') {
    await loadDrawerTab(id, true)
  }
}

export async function openReviewFileInDrawer(
  workspace: BoardWorkspaceInfo,
  location: ReviewLocation
): Promise<void> {
  const root = workspace.path
  const resolvable = root !== null && parseWorkspaceKey(workspace.key) !== null
  const filePath = resolvable ? await resolveReviewFile(root, location) : null
  const opened = openDrawerTab({ workspace, location, filePath, noWorkspace: !resolvable })
  if (!opened.ok) {
    toast.error(
      drawerText(
        '已打开 10 个文件且都有未保存的修改，请先保存或关闭一些',
        '10 files are open and all have unsaved changes. Save or close some first.'
      )
    )
    return
  }
  await (opened.created ? loadDrawerTab(opened.id) : refreshCleanDrawerTab(opened.id))
}

const saving = new Set<string>()

function reportSave(
  tab: DrawerTab,
  text: string,
  result: ReviewFileSaveResult,
  quiet: boolean
): boolean {
  switch (result.kind) {
    case 'saved':
      markTabSaved(tab.id, text, result.signature)
      setDrawerConflict(null)
      if (!quiet) {
        toast.success(drawerText('已保存', 'Saved'))
      }
      return true
    case 'changed':
    case 'missing':
      activateDrawerTab(tab.id)
      setDrawerConflict({ tabId: tab.id, kind: result.kind })
      return false
    case 'not-utf8':
      activateDrawerTab(tab.id)
      toast.error(
        drawerText(
          '文件不是 UTF-8 编码，请在编辑器中处理',
          'This file is not UTF-8 encoded. Handle it in the editor.'
        )
      )
      return false
    case 'error':
      activateDrawerTab(tab.id)
      toast.error(drawerText('保存失败', 'Could not save'), { description: result.message })
      return false
  }
}

/** True when the tab has nothing left unsaved afterwards. Failures leave the edits in place. */
export async function saveDrawerTab(id: string, quiet = false): Promise<boolean> {
  const tab = findTab(id)
  if (!tab || tab.content.status !== 'ready' || !tab.filePath) {
    return tab?.draft === null
  }
  if (tab.draft === null) {
    return true
  }
  if (isFileDirtyInEditor(useAppStore.getState().openFiles, tab.filePath)) {
    activateDrawerTab(id)
    toast.error(
      drawerText('该文件在编辑器中有未保存的修改', 'This file has unsaved changes in the editor'),
      {
        description: drawerText(
          '请先在编辑器里保存或放弃。',
          'Save or discard them in the editor first.'
        )
      }
    )
    return false
  }
  if (saving.has(id)) {
    return false
  }
  saving.add(id)
  try {
    const text = tab.draft
    return reportSave(
      tab,
      text,
      await saveReviewFile(tab.filePath, text, tab.content.signature),
      quiet
    )
  } finally {
    saving.delete(id)
  }
}

/** Saves in order and stops at the first tab that cannot be saved. */
export async function saveDrawerTabs(ids: readonly string[]): Promise<boolean> {
  for (const id of ids) {
    if (!(await saveDrawerTab(id, ids.length > 1))) {
      return false
    }
  }
  return true
}

export type ConflictChoice = 'overwrite' | 'recreate' | 'reload' | 'cancel'

export async function resolveDrawerConflict(id: string, choice: ConflictChoice): Promise<void> {
  const tab = findTab(id)
  if (!tab || !tab.filePath || tab.content.status !== 'ready' || choice === 'cancel') {
    setDrawerConflict(null)
    return
  }
  if (choice === 'reload') {
    setDrawerConflict(null)
    discardTabDraft(id)
    await loadDrawerTab(id)
    return
  }
  const text = tab.draft ?? tab.content.content
  setDrawerConflict(null)
  const result =
    choice === 'recreate'
      ? await saveReviewFile(tab.filePath, text, tab.content.signature, { recreate: true })
      : await overwriteReviewFile(tab.filePath, text)
  reportSave(tab, text, result, false)
}

export async function openDrawerTabInEditor(id: string): Promise<void> {
  const tab = findTab(id)
  if (!tab) {
    return
  }
  const opened = await openReviewLocation(tab.workspace, tab.location)
  if (!opened) {
    toast.error(drawerText(`找不到 ${tab.location.text}`, `Could not find ${tab.location.text}`))
  }
}
