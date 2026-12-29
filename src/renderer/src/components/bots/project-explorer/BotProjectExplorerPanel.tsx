// A bot's Explorer tab: the bound Project's folders and files from the Project root down, listed as
// the Files tab lists a workspace. Registered git members carry a git mark. Files open the way the
// Files tab opens them, as a preview tab of this page.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { ChevronRight, CircleAlert, GitBranch, Link, Loader2, RefreshCw } from 'lucide-react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { FileTypeIcon, FolderIcon } from '@/components/icons/FileTypeIcon'
import { OpenInContextSubmenu } from '@/components/file-actions/OpenInContextSubmenu'
import {
  getRevealInFileManagerLabel,
  revealInFileManager
} from '@/lib/files/os-open/reveal-in-file-manager'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../../shared/bot-types'
import { botTarget, type BotOnHost } from '@/lib/bot-hosts'
import { useBotForWorkspace } from '../../../lib/bots/workspaces/bot-workspace'
import { BotProjectMark } from '../workspaces/BotProjectPicker'
import {
  botProjectExplorerPathChain,
  botProjectExplorerRelativePath,
  buildBotProjectExplorerLayout,
  findBotProjectExplorerRoot
} from './bot-project-explorer-roots'
import {
  buildBotProjectExplorerRows,
  visibleOpenBotProjectFolders,
  type BotProjectExplorerEntryRow
} from './bot-project-explorer-rows'
import { useBotProjectExplorerStore } from './bot-project-explorer-store'
import { useBotProjectExplorerListings } from './use-bot-project-explorer-listings'

const NO_PATHS: readonly string[] = []
const ROW_INDENT = 16
const ROW_PADDING = 8

export default function BotProjectExplorerPanel(): React.JSX.Element | null {
  const workspaceId = useAppStoreKey('activeWorktreeId')
  const bot = useBotForWorkspace(workspaceId)
  return bot ? (
    <BotProjectExplorer key={bot.id} bot={bot} workspaceId={workspaceId ?? null} />
  ) : null
}

export function BotProjectExplorer({
  bot,
  workspaceId
}: {
  bot: Pick<Bot, 'id' | 'projectId'> & BotOnHost
  workspaceId: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const project = useAppStoreKey('projects', (projects) =>
    bot.projectId ? (projects.find((entry) => entry.id === bot.projectId) ?? null) : null
  )
  const repos = useAppStoreKey('repos')
  const layout = useMemo(
    () => (project ? buildBotProjectExplorerLayout(project, repos) : null),
    [project, repos]
  )
  const roots = layout?.roots
  const storedExpanded = useBotProjectExplorerStore((s) => s.expandedByBot[bot.id])
  const selectedPath = useBotProjectExplorerStore((s) => s.selectedByBot[bot.id] ?? null)
  const reveal = useBotProjectExplorerStore((s) => s.revealByBot[bot.id] ?? null)
  const expanded = useMemo(() => new Set(storedExpanded ?? NO_PATHS), [storedExpanded])
  const target = useMemo(() => botTarget(bot), [bot])
  // The Project catalog here names this computer's folders; a bot on another host lists none of them.
  const onThisComputer = target.kind === 'local'
  const { listings, ensureLoaded, refresh } = useBotProjectExplorerListings(target)
  const openFolders = useMemo(
    () => (roots && onThisComputer ? visibleOpenBotProjectFolders(roots, expanded, listings) : []),
    [roots, onThisComputer, expanded, listings]
  )
  const rows = useMemo(
    () =>
      layout ? buildBotProjectExplorerRows(layout.roots, layout.members, expanded, listings) : [],
    [layout, expanded, listings]
  )
  const listRef = useRef<HTMLDivElement>(null)
  const pendingScroll = useRef<string | null>(null)

  useEffect(() => {
    if (roots && roots.length > 0) {
      useBotProjectExplorerStore.getState().initExpanded(
        bot.id,
        roots.map((root) => root.path)
      )
    }
  }, [bot.id, roots])

  useEffect(() => {
    ensureLoaded(openFolders)
  }, [ensureLoaded, openFolders])

  useEffect(() => {
    if (!reveal || !roots) {
      return
    }
    const store = useBotProjectExplorerStore.getState()
    const root = findBotProjectExplorerRoot(roots, reveal.path)
    if (root) {
      store.expandChain(bot.id, botProjectExplorerPathChain(root.path, reveal.path))
      pendingScroll.current = reveal.path
    }
    store.clearReveal(bot.id, reveal.requestId)
  }, [bot.id, reveal, roots])

  useEffect(() => {
    const target = pendingScroll.current
    if (!target || !listRef.current) {
      return
    }
    const row = Array.from(
      listRef.current.querySelectorAll<HTMLElement>('[data-bot-project-path]')
    ).find((element) => element.dataset.botProjectPath === target)
    if (row) {
      pendingScroll.current = null
      row.scrollIntoView?.({ block: 'nearest' })
      row.focus({ preventScroll: true })
    }
  }, [rows])

  const activate = useCallback(
    (row: BotProjectExplorerEntryRow) => {
      const store = useBotProjectExplorerStore.getState()
      store.select(bot.id, row.path)
      if (row.isDirectory) {
        store.toggle(bot.id, row.path)
        return
      }
      if (!workspaceId) {
        return
      }
      // As the Files tab opens a file: a preview tab of this page, focused for reading.
      useAppStore.getState().openFile(
        {
          filePath: row.path,
          // A path outside the page's own folder is named in full, so it reopens after restart.
          relativePath: row.path,
          worktreeId: workspaceId,
          language: detectLanguage(row.name),
          mode: 'edit'
        },
        { preview: true, focusEditor: true, suppressActiveRuntimeFallback: true }
      )
    },
    [bot.id, workspaceId]
  )

  const select = useCallback(
    (row: BotProjectExplorerEntryRow) =>
      useBotProjectExplorerStore.getState().select(bot.id, row.path),
    [bot.id]
  )

  const keepOpen = useCallback(
    (row: BotProjectExplorerEntryRow) => {
      if (!row.isDirectory && workspaceId) {
        useAppStore.getState().makePreviewFilePermanent(row.path)
      }
    },
    [workspaceId]
  )

  if (!onThisComputer) {
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {t(
          'bots.projectExplorer.otherHost',
          "This bot runs on another host, so its Project's folders are not listed here."
        )}
      </p>
    )
  }

  if (!bot.projectId || !project || !layout) {
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {t('bots.projectExplorer.noProject', 'This bot has no Project on this computer.')}
      </p>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
        <BotProjectMark project={project} />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
          {project.displayName}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('bots.projectExplorer.refresh', 'Refresh')}
          title={t('bots.projectExplorer.refresh', 'Refresh')}
          onClick={() => refresh(openFolders)}
        >
          <RefreshCw />
        </Button>
      </div>
      {layout.hasRemoteMembers ? (
        <p className="px-4 pt-2 text-2xs text-muted-foreground">
          {t('bots.projectExplorer.remoteMembers', 'Folders on other hosts are not listed here.')}
        </p>
      ) : null}
      {layout.roots.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          {t('bots.projectExplorer.noFolders', 'This Project has no folders on this computer.')}
        </p>
      ) : (
        <div
          ref={listRef}
          role="tree"
          aria-label={t('bots.projectExplorer.tab', 'Explorer')}
          className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-1 py-1"
        >
          {rows.map((row) =>
            row.kind === 'entry' ? (
              <BotProjectExplorerRow
                key={row.path}
                row={row}
                selected={selectedPath === row.path}
                workspaceId={workspaceId}
                onActivate={activate}
                onKeepOpen={keepOpen}
                onSelect={select}
              />
            ) : (
              <div
                key={row.key}
                className="py-0.5 text-2xs text-muted-foreground italic"
                style={{ paddingLeft: `${row.depth * ROW_INDENT + ROW_PADDING + 28}px` }}
              >
                {row.kind === 'empty'
                  ? t('bots.projectExplorer.emptyFolder', 'Empty folder')
                  : t(
                      'bots.projectExplorer.moreEntries',
                      '{{count}} more — open in Finder to see all',
                      {
                        count: row.count
                      }
                    )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  )
}

function BotProjectExplorerRow({
  row,
  selected,
  workspaceId,
  onActivate,
  onKeepOpen,
  onSelect
}: {
  row: BotProjectExplorerEntryRow
  selected: boolean
  workspaceId: string | null
  onActivate: (row: BotProjectExplorerEntryRow) => void
  onKeepOpen: (row: BotProjectExplorerEntryRow) => void
  onSelect: (row: BotProjectExplorerEntryRow) => void
}): React.JSX.Element {
  const t = useTranslate()
  const copy = (text: string): void => {
    void window.api.ui.writeClipboardText(text)
  }
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
          onSelect(row)
        }
      }}
    >
      <ContextMenuTrigger asChild>
        <button
          type="button"
          role="treeitem"
          aria-expanded={row.isDirectory ? row.open : undefined}
          aria-selected={selected}
          data-bot-project-path={row.path}
          title={row.path}
          className={cn(
            'flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent hover:text-foreground'
          )}
          style={{ paddingLeft: `${row.depth * ROW_INDENT + ROW_PADDING}px` }}
          onClick={() => onActivate(row)}
          onDoubleClick={() => onKeepOpen(row)}
        >
          {row.isDirectory ? (
            <>
              <ChevronRight
                className={cn(
                  'size-3 shrink-0 text-muted-foreground transition-transform',
                  row.open && 'rotate-90'
                )}
              />
              {row.loading ? (
                <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
              ) : row.error ? (
                <CircleAlert className="size-3 shrink-0 text-destructive" />
              ) : (
                <FolderIcon
                  folderPath={row.name}
                  open={row.open}
                  className="size-3 shrink-0 text-muted-foreground"
                />
              )}
            </>
          ) : (
            <>
              <span className="size-3 shrink-0" />
              {row.isSymlink ? (
                <Link className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <FileTypeIcon
                  filePath={row.name}
                  className="size-3 shrink-0 text-muted-foreground"
                />
              )}
            </>
          )}
          <span className={cn('truncate', row.depth === 0 && 'font-medium')}>{row.name}</span>
          {row.error ? (
            <span className="w-0 flex-1 truncate text-destructive" title={row.error}>
              {row.error}
            </span>
          ) : null}
          {row.isGit ? (
            <GitBranch
              aria-label={t('bots.projectExplorer.gitRepository', 'Git repository')}
              className="ml-auto mr-1 size-3 shrink-0 text-muted-foreground"
            />
          ) : null}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-56" onCloseAutoFocus={(event) => event.preventDefault()}>
        <ContextMenuItem onSelect={() => copy(row.path)}>
          {t('auto.components.right.sidebar.FileExplorerRow.b5d436aa30', 'Copy Path')}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => copy(botProjectExplorerRelativePath(row.rootPath, row.path))}
        >
          {t('auto.components.right.sidebar.FileExplorerRow.66a29dde82', 'Copy Relative Path')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <OpenInContextSubmenu
          path={row.path}
          workspaceId={workspaceId}
          owner={LOCAL_EXECUTION_HOST_ID}
        />
        <ContextMenuItem
          onSelect={() => void revealInFileManager(row.path, LOCAL_EXECUTION_HOST_ID)}
        >
          {getRevealInFileManagerLabel(t)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
