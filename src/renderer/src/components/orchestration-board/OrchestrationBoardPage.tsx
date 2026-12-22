import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Network, Search, X } from 'lucide-react'
import { appStoreActions } from '@/store/actions'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { RAIL_PAGE_GUTTER_X, RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { RailPageHeader, RailPageRefreshButton } from '@/components/rail-page/RailPageHeader'
import { OrchestrationBoardDrawer } from './OrchestrationBoardDrawer'
import { OrchestrationBoardGraph } from './OrchestrationBoardGraph'
import { OrchestrationBoardRootList } from './OrchestrationBoardRootList'
import { OrchestrationBoardWorkspacePane } from './OrchestrationBoardWorkspacePane'
import { OrchestrationBoardReviewView } from './OrchestrationBoardReviewView'
import { OrchestrationBoardReviewFileDrawer } from './OrchestrationBoardReviewFileDrawer'
import { BoardViewToggle } from './OrchestrationBoardViewControls'
import {
  BOARD_FILTER_STATUSES,
  boardNodeMatches,
  walkBoardNode,
  type BoardNode,
  type BoardStatus
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardStatusLabel } from './orchestration-board-status'
import { useOrchestrationBoardData } from './use-orchestration-board-data'
import { BoardWorkspaceStatusProvider } from './orchestration-board-workspace-status'
import {
  BoardReviewChecklistsProvider,
  useBoardReviewChecklists
} from './orchestration-board-review-checklists'
import { useOrchestrationBoardSessionActions } from './use-orchestration-board-session-actions'
import { useOrchestrationBoardManualActions } from './use-orchestration-board-manual-actions'
import {
  useOrchestrationBoardFoldPrefs,
  useOrchestrationBoardViewPref,
  type OrchestrationBoardView
} from './use-orchestration-board-fold-prefs'
import { useOrchestrationBoardWorkspaces } from './use-orchestration-board-workspaces'
import {
  boardFoldStacks,
  isBoardFoldActive,
  isBoardRootAllSettled,
  type BoardFoldStack
} from './orchestration-board-fold'

const NO_STATUSES: ReadonlySet<BoardStatus> = new Set()
const NO_STACKS: ReadonlyMap<string, BoardFoldStack> = new Map()
const NO_IDS: ReadonlySet<string> = new Set()

/** Refreshes the board and its review checklists together; the checklist provider sits below the page. */
function BoardRefreshButton({
  label,
  busy,
  onRefresh
}: {
  label: string
  busy: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const checklists = useBoardReviewChecklists()
  return (
    <RailPageRefreshButton
      label={label}
      busy={busy}
      onRefresh={() => {
        onRefresh()
        checklists?.refresh()
      }}
    />
  )
}

/** Full-screen board of orchestrated sessions: who dispatched whom, and how each dispatch stands. */
export default function OrchestrationBoardPage(): React.JSX.Element {
  const t = useTranslate()
  const closePage = appStoreActions.closeOrchestrationBoardPage
  const { roots, sessions, workspaceStatuses, now, loading, error, refresh } =
    useOrchestrationBoardData()
  const actions = useOrchestrationBoardSessionActions(sessions)
  const manualActions = useOrchestrationBoardManualActions(refresh)
  const [rootId, setRootId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const [statuses, setStatuses] = useState<ReadonlySet<BoardStatus>>(NO_STATUSES)
  const [fitVersion, setFitVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  const { hideCompleted, setHideCompleted, doneRootsOpen, setDoneRootsOpen } =
    useOrchestrationBoardFoldPrefs()
  // Parents whose folded settled workers the person opened; forgotten with the orchestration.
  const [expandedStacks, setExpandedStacks] = useState<ReadonlySet<string>>(NO_IDS)
  const [view, setView] = useOrchestrationBoardViewPref()
  const workspaces = useOrchestrationBoardWorkspaces(roots)

  // With completed work hidden, the board opens on an orchestration that still needs something.
  const root =
    roots.find((candidate) => candidate.node.id === rootId) ??
    (hideCompleted ? roots.find((candidate) => !isBoardRootAllSettled(candidate)) : undefined) ??
    roots[0] ??
    null
  const filter = useMemo(() => ({ query, statuses }), [query, statuses])
  const foldActive = isBoardFoldActive(hideCompleted, filter)
  const foldStacks = useMemo(() => {
    if (!root || !foldActive) {
      return NO_STACKS
    }
    // The selected session and search hits stay visible.
    const keepVisible = new Set<string>()
    if (selectedId) {
      keepVisible.add(selectedId)
    }
    if (query.trim()) {
      walkBoardNode(root.node, (node) => {
        if (boardNodeMatches(node, { query, statuses: NO_STATUSES })) {
          keepVisible.add(node.id)
        }
      })
    }
    return boardFoldStacks(root.node, { expanded: expandedStacks, keepVisible })
  }, [expandedStacks, foldActive, query, root, selectedId])

  const { selectedNode, selectedParent } = useMemo(() => {
    const nodes = new Map<string, BoardNode>()
    // The workspace view lists workers from every orchestration, so any of them can be selected.
    for (const candidate of view === 'workspace' ? roots : root ? [root] : []) {
      walkBoardNode(candidate.node, (node) => nodes.set(node.id, node))
    }
    const node = selectedId ? (nodes.get(selectedId) ?? null) : null
    const parent = node?.parentId ? (nodes.get(node.parentId) ?? null) : null
    return { selectedNode: node, selectedParent: parent }
  }, [root, roots, selectedId, view])

  const selectRoot = useCallback((id: string): void => {
    setRootId(id)
    setSelectedId(null)
    setCollapsed(new Set())
    setExpandedStacks(NO_IDS)
  }, [])
  const changeView = (next: OrchestrationBoardView): void => {
    setView(next)
    setSelectedId(null)
  }
  // From a workspace card back to the worker's place in its dispatch tree.
  const openInDispatch = useCallback(
    (rootKey: string, nodeId: string): void => {
      setView('dispatch')
      selectRoot(rootKey)
      setSelectedId(nodeId)
    },
    [selectRoot, setView]
  )
  const expandStack = useCallback((parentId: string): void => {
    setExpandedStacks((current) => new Set(current).add(parentId))
  }, [])
  const toggleHideCompleted = (): void => {
    setHideCompleted(!hideCompleted)
    setExpandedStacks(NO_IDS)
    setFitVersion((version) => version + 1)
  }
  const toggleCollapse = useCallback((id: string): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })
  }, [])
  const expandAll = useCallback((): void => {
    setCollapsed(new Set())
    setFitVersion((version) => version + 1)
  }, [])
  const toggleStatus = (status: BoardStatus): void =>
    setStatuses((current) => {
      const next = new Set(current)
      if (!next.delete(status)) {
        next.add(status)
      }
      return next
    })

  // Esc closes the drawer first, then leaves the board; menus and text fields keep their own Esc.
  const hasSelection = selectedNode !== null
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || hasVisibleOverlay()) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
      ) {
        return
      }
      event.preventDefault()
      if (hasSelection) {
        setSelectedId(null)
        return
      }
      closePage()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [closePage, hasSelection])

  const emptyBody = loading ? (
    <p className="text-sm text-muted-foreground">
      {t('orchestrationBoard.loading', 'Loading orchestration records…')}
    </p>
  ) : (
    <div className="max-w-sm text-center">
      <Network className="mx-auto mb-2 size-6 text-muted-foreground" aria-hidden />
      <p className="text-sm font-medium">
        {t('orchestrationBoard.empty.title', 'No orchestration records yet')}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t(
          'orchestrationBoard.empty.body',
          'Sessions that a main session dispatches through Orca orchestration appear here. Only dispatches made after this experiment was turned on are recorded.'
        )}
      </p>
    </div>
  )

  const drawer = selectedNode ? (
    <OrchestrationBoardDrawer
      node={selectedNode}
      parent={selectedParent}
      now={now}
      actions={actions}
      manualActions={manualActions}
      onSelect={setSelectedId}
      onClose={() => setSelectedId(null)}
      onHookBlockCleared={refresh}
    />
  ) : null

  return (
    <BoardWorkspaceStatusProvider recorded={workspaceStatuses} refresh={refresh}>
      <BoardReviewChecklistsProvider>
        <RailPage as="main" aria-label={t('orchestrationBoard.title', 'Orchestration Board')}>
          <RailPageHeader
            title={t('orchestrationBoard.title', 'Orchestration Board')}
            count={roots.length}
            close={{
              label: t('orchestrationBoard.close', 'Close Orchestration Board'),
              tooltip: t('orchestrationBoard.closeTooltip', 'Close · Esc'),
              onClose: closePage
            }}
            actions={
              <BoardRefreshButton
                label={t('orchestrationBoard.refresh', 'Refresh')}
                busy={loading}
                onRefresh={refresh}
              />
            }
          />
          <RailPageBody>
            <div
              className={cn(
                'flex h-[42px] shrink-0 items-center gap-3 border-b border-border',
                RAIL_PAGE_GUTTER_X
              )}
            >
              <BoardViewToggle view={view} onChange={changeView} />
              {view === 'review' ? null : (
                <>
                  <div className="flex h-7 w-64 items-center gap-1.5 rounded-md border border-border bg-input/50 px-2 focus-within:ring-2 focus-within:ring-ring/40">
                    <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <ImeInput
                      ref={searchRef}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t(
                        'orchestrationBoard.search.placeholder',
                        'Search title, branch or directory…'
                      )}
                      aria-label={t(
                        'orchestrationBoard.search.label',
                        'Search orchestrated sessions'
                      )}
                      className="min-w-0 flex-1 bg-transparent py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                    />
                    {query ? (
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        aria-label={t('orchestrationBoard.search.clear', 'Clear search')}
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                      >
                        <X className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                  <div
                    role="group"
                    aria-label={t('orchestrationBoard.filter.label', 'Filter by status')}
                    className="flex flex-wrap gap-1"
                  >
                    {BOARD_FILTER_STATUSES.map((status) => {
                      const on = statuses.has(status)
                      return (
                        <button
                          key={status}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleStatus(status)}
                          className={cn(
                            'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            on
                              ? 'border-foreground/30 bg-accent text-foreground'
                              : 'border-border text-muted-foreground hover:bg-accent/60'
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn('size-1.5 rounded-full', BOARD_STATUS_STYLE[status].dot)}
                          />
                          {boardStatusLabel(status, t)}
                        </button>
                      )
                    })}
                  </div>
                  <button
                    type="button"
                    aria-pressed={hideCompleted}
                    onClick={toggleHideCompleted}
                    title={
                      hideCompleted && !foldActive
                        ? t(
                            'orchestrationBoard.fold.filterOverrides',
                            'The status filter asks for completed or stopped sessions, so they are shown.'
                          )
                        : undefined
                    }
                    className={cn(
                      'ml-auto inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      hideCompleted
                        ? 'border-foreground/30 bg-accent text-foreground'
                        : 'border-border text-muted-foreground hover:bg-accent/60'
                    )}
                  >
                    {hideCompleted ? (
                      <EyeOff className="size-3" aria-hidden />
                    ) : (
                      <Eye className="size-3" aria-hidden />
                    )}
                    {t('orchestrationBoard.fold.hideCompleted', 'Hide completed')}
                  </button>
                </>
              )}
            </div>
            {error ? (
              <p role="alert" className={cn('py-1.5 text-xs text-destructive', RAIL_PAGE_GUTTER_X)}>
                {error}
              </p>
            ) : null}
            {view === 'review' ? (
              <OrchestrationBoardReviewView />
            ) : view === 'workspace' ? (
              <OrchestrationBoardWorkspacePane
                roots={roots}
                workspaces={workspaces}
                now={now}
                query={query}
                statuses={statuses}
                fold={foldActive}
                selectedId={selectedNode?.id ?? null}
                drawer={drawer}
                emptyBody={emptyBody}
                onSelect={setSelectedId}
                onOpenInDispatch={openInDispatch}
              />
            ) : (
              <div className="grid min-h-0 flex-1 grid-cols-[16.5rem_minmax(0,1fr)]">
                <OrchestrationBoardRootList
                  roots={roots}
                  selectedId={root?.node.id ?? null}
                  now={now}
                  foldDone={hideCompleted}
                  doneOpen={doneRootsOpen}
                  onDoneOpenChange={setDoneRootsOpen}
                  onSelect={selectRoot}
                />
                {root ? (
                  <div className="flex min-h-0 min-w-0">
                    <OrchestrationBoardGraph
                      root={root}
                      now={now}
                      filter={filter}
                      selectedId={selectedNode?.id ?? null}
                      collapsed={collapsed}
                      fitVersion={fitVersion}
                      manualActions={manualActions}
                      foldStacks={foldStacks}
                      workspaces={workspaces}
                      onSelect={setSelectedId}
                      onToggleCollapse={toggleCollapse}
                      onExpandAll={expandAll}
                      onExpandStack={expandStack}
                    />
                    {drawer}
                  </div>
                ) : (
                  <div className="flex items-center justify-center">{emptyBody}</div>
                )}
              </div>
            )}
          </RailPageBody>
        </RailPage>
        <OrchestrationBoardReviewFileDrawer />
      </BoardReviewChecklistsProvider>
    </BoardWorkspaceStatusProvider>
  )
}
