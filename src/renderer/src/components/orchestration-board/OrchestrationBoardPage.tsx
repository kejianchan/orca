import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Network, Search, X } from 'lucide-react'
import { useAppStore } from '@/store/index'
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
import {
  BOARD_FILTER_STATUSES,
  walkBoardNode,
  type BoardNode,
  type BoardStatus
} from './orchestration-board-model'
import { BOARD_STATUS_STYLE, boardStatusLabel } from './orchestration-board-status'
import { useOrchestrationBoardData } from './use-orchestration-board-data'
import { useOrchestrationBoardSessionActions } from './use-orchestration-board-session-actions'

const NO_STATUSES: ReadonlySet<BoardStatus> = new Set()

/** Full-screen board of orchestrated sessions: who dispatched whom, and how each dispatch stands. */
export default function OrchestrationBoardPage(): React.JSX.Element {
  const t = useTranslate()
  const closePage = useAppStore((s) => s.closeOrchestrationBoardPage)
  const { roots, sessions, now, loading, error, refresh } = useOrchestrationBoardData()
  const actions = useOrchestrationBoardSessionActions(sessions)
  const [rootId, setRootId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const [statuses, setStatuses] = useState<ReadonlySet<BoardStatus>>(NO_STATUSES)
  const [fitVersion, setFitVersion] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)

  const root = roots.find((candidate) => candidate.node.id === rootId) ?? roots[0] ?? null
  const filter = useMemo(() => ({ query, statuses }), [query, statuses])

  const { selectedNode, selectedParent } = useMemo(() => {
    const nodes = new Map<string, BoardNode>()
    if (root) {
      walkBoardNode(root.node, (node) => nodes.set(node.id, node))
    }
    const node = selectedId ? (nodes.get(selectedId) ?? null) : null
    const parent = node?.parentId ? (nodes.get(node.parentId) ?? null) : null
    return { selectedNode: node, selectedParent: parent }
  }, [root, selectedId])

  const selectRoot = useCallback((id: string): void => {
    setRootId(id)
    setSelectedId(null)
    setCollapsed(new Set())
  }, [])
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

  return (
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
          <RailPageRefreshButton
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
              aria-label={t('orchestrationBoard.search.label', 'Search orchestrated sessions')}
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
        </div>
        {error ? (
          <p role="alert" className={cn('py-1.5 text-xs text-destructive', RAIL_PAGE_GUTTER_X)}>
            {error}
          </p>
        ) : null}
        <div className="grid min-h-0 flex-1 grid-cols-[16.5rem_minmax(0,1fr)]">
          <OrchestrationBoardRootList
            roots={roots}
            selectedId={root?.node.id ?? null}
            now={now}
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
                onSelect={setSelectedId}
                onToggleCollapse={toggleCollapse}
                onExpandAll={expandAll}
              />
              {selectedNode ? (
                <OrchestrationBoardDrawer
                  node={selectedNode}
                  parent={selectedParent}
                  now={now}
                  actions={actions}
                  onSelect={setSelectedId}
                  onClose={() => setSelectedId(null)}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex items-center justify-center">{emptyBody}</div>
          )}
        </div>
      </RailPageBody>
    </RailPage>
  )
}
