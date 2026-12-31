// One standalone Monaco editor for every drawer tab: each tab owns an in-memory model, switching tabs swaps the model
// (keeping each tab's undo stack) and restores its cursor and scroll. Model URIs use their own scheme so they never
// collide with the editor tabs' file models.
import { useEffect, useMemo, useRef, useState } from 'react'
import Editor, { type OnMount } from '@monaco-editor/react'
import type * as MonacoApi from 'monaco-editor'
import type { editor, Uri } from 'monaco-editor'
import { installMonacoEditorFindShortcut } from '@/components/editor/commands/editor-shortcuts'
import { cn } from '@/lib/class-names'
import { monacoFindOptions } from '@/components/editor/monaco/monaco-find-options'
import { monacoTypographyOptions } from '@/lib/editor/appearance/editor-typography'
import { useEditorTypography } from '@/lib/editor/appearance/use-editor-typography'
import { useMonacoTheme } from '@/lib/editor/appearance/use-monaco-theme'
import '@/lib/editor/monaco/monaco-setup'
import { detectLanguage } from '#shared/editor-language/editor-language-detect'
import {
  setTabDraft,
  setTabViewState,
  type DrawerTab
} from './orchestration-board-review-file-drawer-store'

type ModelEntry = { model: editor.ITextModel; rev: number; hitIds: string[]; revealed: number }

const HIT_LINE_CLASS = 'review-file-hit-line'
const MODEL_AUTHORITY = 'orca-review-drawer'

function tabText(tab: DrawerTab): string {
  return tab.content.status === 'ready' ? (tab.draft ?? tab.content.content) : ''
}

/** Sets the model's text with `applying` raised, so the change listener does not record it as a draft. */
function replaceModelText(
  applying: { current: boolean },
  model: editor.ITextModel,
  text: string
): void {
  applying.current = true
  try {
    model.setValue(text)
  } finally {
    applying.current = false
  }
}

export function OrchestrationBoardReviewFileEditor({
  tabs,
  activeTab,
  readOnly
}: {
  tabs: readonly DrawerTab[]
  activeTab: DrawerTab | null
  readOnly: boolean
}): React.JSX.Element {
  const typography = useEditorTypography()
  const monacoTheme = useMonacoTheme()
  const [mountedEditor, setMountedEditor] = useState<editor.IStandaloneCodeEditor | null>(null)
  const monacoRef = useRef<typeof MonacoApi | null>(null)
  const entries = useRef(new Map<string, ModelEntry>())
  const shownId = useRef<string | null>(null)
  const applying = useRef(false)
  const uriSeq = useRef(0)

  const options = useMemo<editor.IStandaloneEditorConstructionOptions>(
    () => ({
      automaticLayout: true,
      contextmenu: true,
      dropIntoEditor: { enabled: false },
      fixedOverflowWidgets: true,
      ...monacoTypographyOptions(typography),
      find: monacoFindOptions,
      glyphMargin: false,
      minimap: { enabled: false },
      padding: { top: 8, bottom: 8 },
      scrollBeyondLastLine: false,
      scrollbar: { alwaysConsumeMouseWheel: false },
      stickyScroll: { enabled: false },
      wordWrap: 'off'
    }),
    [typography]
  )

  const handleMount: OnMount = (instance, monaco) => {
    monacoRef.current = monaco
    const cleanupFind = installMonacoEditorFindShortcut(instance)
    instance.onDidDispose(cleanupFind)
    setMountedEditor(instance)
  }

  useEffect(() => {
    mountedEditor?.updateOptions({ readOnly })
  }, [mountedEditor, readOnly])

  // Release the models of closed tabs.
  useEffect(() => {
    const live = new Set(tabs.map((tab) => tab.id))
    for (const [id, entry] of entries.current) {
      if (!live.has(id)) {
        entry.model.dispose()
        entries.current.delete(id)
        if (shownId.current === id) {
          shownId.current = null
        }
      }
    }
  }, [tabs])

  // Show the active tab's model, reloading it when its text was replaced from outside, and jump on a new open request.
  useEffect(() => {
    const monaco = monacoRef.current
    const instance = mountedEditor
    if (!monaco || !instance || !activeTab || activeTab.content.status !== 'ready') {
      return
    }
    const tab = activeTab
    let entry = entries.current.get(tab.id)
    if (!entry) {
      const name = (tab.filePath ?? tab.location.path).split(/[\\/]/).at(-1) ?? 'file'
      const uri: Uri = monaco.Uri.from({
        scheme: 'inmemory',
        authority: MODEL_AUTHORITY,
        path: `/${(uriSeq.current += 1)}/${name}`
      })
      const model = monaco.editor.createModel(
        tabText(tab),
        detectLanguage(tab.filePath ?? tab.location.path),
        uri
      )
      model.onDidChangeContent(() => {
        if (!applying.current) {
          setTabDraft(tab.id, model.getValue())
        }
      })
      entry = { model, rev: tab.contentRev, hitIds: [], revealed: -1 }
      entries.current.set(tab.id, entry)
    } else if (entry.rev !== tab.contentRev) {
      replaceModelText(applying, entry.model, tabText(tab))
      entry.rev = tab.contentRev
    }
    if (instance.getModel() !== entry.model) {
      const previous = shownId.current
      if (previous && previous !== tab.id) {
        setTabViewState(previous, instance.saveViewState())
      }
      const anonymous = instance.getModel()
      instance.setModel(entry.model)
      // The wrapper's initial placeholder model is ours to release once a real one replaces it.
      if (anonymous && anonymous.uri.authority !== MODEL_AUTHORITY) {
        anonymous.dispose()
      }
    }
    shownId.current = tab.id
    if (entry.revealed !== tab.revealNonce) {
      entry.revealed = tab.revealNonce
      const line = Math.min(Math.max(tab.location.line ?? 1, 1), entry.model.getLineCount())
      entry.hitIds = entry.model.deltaDecorations(
        entry.hitIds,
        tab.location.line
          ? [
              {
                range: new monaco.Range(line, 1, line, 1),
                options: { isWholeLine: true, className: HIT_LINE_CLASS }
              }
            ]
          : []
      )
      instance.setPosition({ lineNumber: line, column: 1 })
      instance.revealLineInCenter(line)
    } else if (tab.viewState) {
      instance.restoreViewState(tab.viewState)
    }
  }, [mountedEditor, activeTab, tabs])

  // Leaving the board unmounts the editor: keep the cursor and scroll, and free every model.
  useEffect(() => {
    const instance = mountedEditor
    const live = entries.current
    return () => {
      const id = shownId.current
      try {
        if (instance && id) {
          setTabViewState(id, instance.saveViewState())
        }
      } catch {
        // The editor may already be disposed with its wrapper; the view state is a nicety.
      }
      for (const entry of live.values()) {
        entry.model.dispose()
      }
      live.clear()
    }
  }, [mountedEditor])

  const showEditor = activeTab?.content.status === 'ready'
  return (
    <div
      data-slot="review-file-editor"
      className={cn(
        'code-editor-colors relative min-h-0 flex-1 overflow-hidden bg-editor-surface [&_.review-file-hit-line]:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]',
        !showEditor && 'hidden'
      )}
    >
      <div className="absolute inset-0">
        <Editor
          height="100%"
          defaultLanguage="plaintext"
          defaultValue=""
          keepCurrentModel
          theme={monacoTheme}
          onMount={handleMount}
          options={options}
          loading={<div className="h-full w-full bg-editor-surface" aria-hidden="true" />}
        />
      </div>
    </div>
  )
}
