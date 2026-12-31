// Non-modal right-hand drawer that edits files opened from review checklist entries. One instance is mounted by the
// board page; the tabs live in the module store so both checklist entry points share it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, RefreshCw, Save, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { editorShortcutMatches } from '@/components/editor/commands/editor-shortcuts'
import { isMonacoFindWidgetOpen } from '@/components/editor/monaco/monaco-find-widget'
import { useSidebarResize } from '@/hooks/useSidebarResize'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  drawerText,
  loadDrawerTab,
  openDrawerTabInEditor,
  refreshCleanDrawerTab,
  saveDrawerTab,
  saveDrawerTabs
} from './orchestration-board-review-file-drawer-actions'
import {
  activateDrawerTab,
  closeDrawerPanel,
  discardTabDraft,
  dirtyTabs,
  getDrawerState,
  isFileDirtyInEditor,
  isTabDirty,
  onBoardLeave,
  removeDrawerTabs,
  useDrawerState,
  type DrawerTab
} from './orchestration-board-review-file-drawer-store'
import { OrchestrationBoardReviewFileEditor } from './OrchestrationBoardReviewFileEditor'
import { TabPlaceholder } from './OrchestrationBoardReviewFilePlaceholder'
import { OrchestrationBoardReviewFileTabs } from './OrchestrationBoardReviewFileTabs'
import {
  SaveConflictDialog,
  UnsavedChangesDialog,
  type LeavePrompt
} from './OrchestrationBoardReviewFileDialogs'

const WIDTH_KEY = 'orca.orchestrationBoard.reviewFileDrawerWidth'
const MIN_WIDTH = 420
const HEADER_OFFSET = '3.25rem'

function widthBounds(): { min: number; max: number } {
  return { min: MIN_WIDTH, max: Math.max(MIN_WIDTH, window.innerWidth - 240) }
}

function initialWidth(): number {
  const { min, max } = widthBounds()
  const saved = Number(window.localStorage.getItem(WIDTH_KEY))
  const wanted = Number.isFinite(saved) && saved > 0 ? saved : window.innerWidth / 2
  return Math.round(Math.min(max, Math.max(min, wanted)))
}

export function OrchestrationBoardReviewFileDrawer(): React.JSX.Element | null {
  const { open, tabs, activeId, conflict } = useDrawerState()
  const openFiles = useAppStoreKey('openFiles')
  const [prompt, setPrompt] = useState<LeavePrompt | null>(null)
  const [width, setWidth] = useState(initialWidth)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? null
  const readOnly = isFileDirtyInEditor(openFiles, activeTab?.filePath ?? null)

  // Inline, not widthBounds(): React Compiler caches that call, and the limit must follow window resizes.
  const maxWidth = Math.max(MIN_WIDTH, window.innerWidth - 240)
  const { containerRef, onResizeStart } = useSidebarResize<HTMLDivElement>({
    isOpen: true,
    width,
    minWidth: MIN_WIDTH,
    maxWidth,
    deltaSign: -1,
    setWidth: (next) => {
      setWidth(next)
      window.localStorage.setItem(WIDTH_KEY, String(next))
    }
  })
  const widthRef = useRef(width)
  // Why layout effect: React Compiler forbids writing a ref during render.
  useLayoutEffect(() => {
    widthRef.current = width
  }, [width])
  // Set once on mount; later widths are applied by the resize hook, so a re-render never undoes a drag.
  const attachContent = useCallback(
    (node: HTMLDivElement | null) => {
      contentRef.current = node
      containerRef.current = node
      if (node) {
        node.style.width = `${widthRef.current}px`
      }
    },
    [containerRef]
  )

  const requestLeave = useCallback(
    (ids: string[], onProceed: () => void, closing = false): void => {
      const dirty = dirtyTabs(getDrawerState().tabs).filter((tab) => ids.includes(tab.id))
      if (dirty.length === 0) {
        onProceed()
        return
      }
      setPrompt({ ids: dirty.map((tab) => tab.id), onProceed, closing })
    },
    []
  )
  const requestCloseTabs = useCallback(
    (ids: string[]): void => requestLeave(ids, () => removeDrawerTabs(ids)),
    [requestLeave]
  )
  const requestCloseDrawer = useCallback(
    (): void =>
      requestLeave(
        getDrawerState().tabs.map((tab) => tab.id),
        closeDrawerPanel,
        true
      ),
    [requestLeave]
  )

  // The app routes Cmd+S / Cmd+W globally; while focus is in the drawer they belong to it, not the editor tabs.
  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const root = contentRef.current
      if (!root || !(event.target instanceof Node) || !root.contains(event.target)) {
        return
      }
      const save = editorShortcutMatches('editor.save', event)
      if (!save && !editorShortcutMatches('tab.close', event)) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || !activeId) {
        return
      }
      if (save) {
        void saveDrawerTab(activeId)
      } else {
        requestCloseTabs([activeId])
      }
    }
    addAppKeyListener('keydown', onKeyDown, { first: true })
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [open, activeId, requestCloseTabs])

  useEffect(() => {
    if (!open) {
      return
    }
    const onFocus = (): void => {
      if (activeId) {
        void refreshCleanDrawerTab(activeId)
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [open, activeId])

  // The board page unmounts on view switch: dirty drawers stay open in the store and come back with the board.
  useEffect(
    () => () => {
      if (onBoardLeave().dirtyCount > 0) {
        toast.info(
          drawerText(
            '审查抽屉有未保存的修改，回到看板可继续',
            'The review drawer has unsaved changes. Come back to the board to continue.'
          )
        )
      }
    },
    []
  )

  if (tabs.length === 0 && !open) {
    return null
  }
  const dirty = activeTab ? isTabDirty(activeTab) : false
  const canSave = dirty && !readOnly && activeTab?.content.status === 'ready'
  const filePath = activeTab ? (activeTab.filePath ?? activeTab.location.path) : ''
  const relative = activeTab ? activeTab.location.path : ''

  const runProceed = (after: () => void): void => {
    setPrompt(null)
    after()
  }

  return (
    <>
      <Sheet
        open={open}
        modal={false}
        onOpenChange={(next) => {
          if (!next) {
            requestCloseDrawer()
          }
        }}
      >
        <SheetContent
          ref={attachContent}
          side="right"
          showCloseButton={false}
          data-review-file-drawer=""
          className="sm:max-w-none"
          style={{ top: HEADER_OFFSET, height: `calc(100% - ${HEADER_OFFSET})` }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            contentRef.current?.querySelector<HTMLElement>('.monaco-editor textarea')?.focus()
          }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            // Monaco closes its own find box on Esc; only a bare Esc dismisses the drawer.
            if (isMonacoFindWidgetOpen(contentRef.current)) {
              event.preventDefault()
            }
          }}
        >
          <SheetTitle className="sr-only">{drawerText('审查文件', 'Review file')}</SheetTitle>
          <SheetDescription className="sr-only">{filePath}</SheetDescription>
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={onResizeStart}
            className="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize hover:bg-ring/40"
          />
          <OrchestrationBoardReviewFileTabs
            tabs={tabs}
            activeId={activeId}
            onSelect={(id) => {
              activateDrawerTab(id)
              void refreshCleanDrawerTab(id)
            }}
            onClose={(id) => requestCloseTabs([id])}
            onCloseMany={requestCloseTabs}
            onCopyPath={(tab) => copyPath(tab)}
            onOpenInEditor={(tab) =>
              requestLeave([tab.id], () => void openDrawerTabInEditor(tab.id))
            }
          />
          {activeTab ? (
            <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs" title={filePath}>
                  {relative}
                  {activeTab.location.line ? `:${activeTab.location.line}` : ''}
                </div>
                <div className="truncate text-2xs text-muted-foreground">
                  {activeTab.workspace.name}
                </div>
              </div>
              <Button
                size="xs"
                disabled={!canSave}
                onClick={() => void saveDrawerTab(activeTab.id)}
              >
                <Save aria-hidden />
                {drawerText('保存', 'Save')}
              </Button>
              <Button
                variant="ghost-muted"
                size="xs"
                disabled={!activeTab.filePath}
                onClick={() =>
                  requestLeave([activeTab.id], () => void loadDrawerTab(activeTab.id, true))
                }
              >
                <RefreshCw aria-hidden />
                {drawerText('刷新', 'Refresh')}
              </Button>
              <Button variant="ghost-muted" size="xs" onClick={() => copyPath(activeTab)}>
                <Copy aria-hidden />
                {drawerText('复制路径', 'Copy path')}
              </Button>
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() =>
                  requestLeave([activeTab.id], () => void openDrawerTabInEditor(activeTab.id))
                }
              >
                <ExternalLink aria-hidden />
                {drawerText('在编辑器中打开', 'Open in editor')}
              </Button>
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={drawerText('关闭抽屉', 'Close drawer')}
                onClick={requestCloseDrawer}
              >
                <X aria-hidden />
              </Button>
            </div>
          ) : null}
          {readOnly && activeTab ? (
            <div className="flex shrink-0 items-center gap-2 bg-status-warning-background px-3 py-1.5 text-xs text-status-warning-text">
              <span className="min-w-0 flex-1">
                {drawerText(
                  '该文件在编辑器中有未保存的修改，请先在编辑器里保存或放弃',
                  'This file has unsaved changes in the editor. Save or discard them there first.'
                )}
              </span>
              <Button
                variant="outline"
                size="xs"
                onClick={() => void openDrawerTabInEditor(activeTab.id)}
              >
                {drawerText('在编辑器中打开', 'Open in editor')}
              </Button>
            </div>
          ) : null}
          {activeTab ? <TabPlaceholder tab={activeTab} /> : null}
          <OrchestrationBoardReviewFileEditor
            tabs={tabs}
            activeTab={activeTab}
            readOnly={readOnly}
          />
        </SheetContent>
      </Sheet>
      {prompt ? (
        <UnsavedChangesDialog
          prompt={prompt}
          tabs={tabs}
          onCancel={() => setPrompt(null)}
          onDiscard={() => {
            prompt.ids.forEach(discardTabDraft)
            runProceed(prompt.onProceed)
          }}
          onSave={(keep) => {
            setPrompt(null)
            void saveDrawerTabs(keep).then((saved) => {
              if (saved) {
                prompt.ids.filter((id) => !keep.includes(id)).forEach(discardTabDraft)
                prompt.onProceed()
              }
            })
          }}
        />
      ) : null}
      {conflict ? (
        <SaveConflictDialog
          conflict={conflict}
          tab={tabs.find((tab) => tab.id === conflict.tabId)}
        />
      ) : null}
    </>
  )
}

function copyPath(tab: DrawerTab): void {
  void navigator.clipboard
    .writeText(tab.filePath ?? tab.location.path)
    .then(() => toast.success(drawerText('已复制路径', 'Path copied')))
    .catch(() => toast.error(drawerText('复制失败', 'Could not copy')))
}
