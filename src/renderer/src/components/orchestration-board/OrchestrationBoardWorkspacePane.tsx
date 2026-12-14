import { useCallback, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { boardNodeMatches, type BoardRoot, type BoardStatus } from './orchestration-board-model'
import type { BoardNodeWorkspace } from './orchestration-board-workspace'
import {
  boardDispatcherKey,
  boardDispatchers,
  buildBoardWorkspaceGroups,
  type BoardDispatcherKey
} from './orchestration-board-workspace-groups'
import { OrchestrationBoardWorkspaceList } from './OrchestrationBoardWorkspaceList'
import { OrchestrationBoardWorkspaceView } from './OrchestrationBoardWorkspaceView'
import { BoardDispatcherFilter } from './OrchestrationBoardViewControls'
import { useBoardWorkspaceStatus } from './orchestration-board-workspace-status'

const NO_STATUSES: ReadonlySet<BoardStatus> = new Set()

/**
 * The board's "by workspace" view: a dispatcher filter, the workspaces with dispatched work on the left, and the
 * selected workspace's sessions on the right, beside the same drawer the dispatch view opens.
 */
export function OrchestrationBoardWorkspacePane({
  roots,
  workspaces,
  now,
  query,
  statuses,
  fold,
  selectedId,
  drawer,
  emptyBody,
  onSelect,
  onOpenInDispatch
}: {
  roots: readonly BoardRoot[]
  workspaces: ReadonlyMap<string, BoardNodeWorkspace>
  now: number
  query: string
  statuses: ReadonlySet<BoardStatus>
  /** Whether "Hide completed" folds settled sessions. */
  fold: boolean
  selectedId: string | null
  /** The selected session's drawer, or null. */
  drawer: React.ReactNode
  /** What the board shows when nothing was ever orchestrated, or while it loads. */
  emptyBody: React.ReactNode
  onSelect: (id: string | null) => void
  onOpenInDispatch: (rootId: string, nodeId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  // With bots off there is no catalog to name a Home by; every main session reads as a terminal one.
  const bots = useBots(useBotsEnabled())
  const [groupKey, setGroupKey] = useState<string | null>(null)
  const [dispatcher, setDispatcher] = useState<BoardDispatcherKey | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [releasedOpen, setReleasedOpen] = useState(false)
  const statusOf = useBoardWorkspaceStatus()?.statusOf

  const dispatchers = useMemo(() => boardDispatchers(roots, bots), [bots, roots])
  // A dispatcher that no longer has orchestrations stops filtering.
  const activeDispatcher =
    dispatcher && dispatchers.some((candidate) => candidate.key === dispatcher) ? dispatcher : null
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return buildBoardWorkspaceGroups(roots, workspaces, {
      now,
      statusOf,
      include: (entry) => {
        if (activeDispatcher && boardDispatcherKey(entry.root, bots) !== activeDispatcher) {
          return false
        }
        if (statuses.size > 0 && !(entry.node.status && statuses.has(entry.node.status))) {
          return false
        }
        // Search also finds a session by the workspace it runs in.
        const label = workspaces.get(entry.node.id)?.label?.toLowerCase()
        return (
          boardNodeMatches(entry.node, { query, statuses: NO_STATUSES }) ||
          Boolean(needle && label?.includes(needle))
        )
      }
    })
  }, [activeDispatcher, bots, now, query, roots, statusOf, statuses, workspaces])
  const group = groups.find((candidate) => candidate.key === groupKey) ?? groups[0] ?? null

  const selectGroup = useCallback(
    (key: string): void => {
      setGroupKey(key)
      onSelect(null)
    },
    [onSelect]
  )
  const selectDispatcher = (key: BoardDispatcherKey | null): void => {
    setDispatcher(key)
    onSelect(null)
  }

  return (
    <>
      {dispatchers.length > 1 ? (
        <BoardDispatcherFilter
          dispatchers={dispatchers}
          selected={activeDispatcher}
          onSelect={selectDispatcher}
        />
      ) : null}
      <div className="grid min-h-0 flex-1 grid-cols-[16.5rem_minmax(0,1fr)]">
        <OrchestrationBoardWorkspaceList
          groups={groups}
          selectedKey={group?.key ?? null}
          now={now}
          historyOpen={historyOpen}
          onHistoryOpenChange={setHistoryOpen}
          releasedOpen={releasedOpen}
          onReleasedOpenChange={setReleasedOpen}
          onSelect={selectGroup}
        />
        {group ? (
          <div className="flex min-h-0 min-w-0">
            <OrchestrationBoardWorkspaceView
              group={group}
              workspaces={workspaces}
              bots={bots}
              now={now}
              selectedId={selectedId}
              fold={fold}
              onSelect={onSelect}
              onOpenInDispatch={onOpenInDispatch}
            />
            {drawer}
          </div>
        ) : (
          <div className="flex items-center justify-center">
            {roots.length === 0 ? (
              emptyBody
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('orchestrationBoard.workspace.empty', 'No sessions match')}
              </p>
            )}
          </div>
        )}
      </div>
    </>
  )
}
