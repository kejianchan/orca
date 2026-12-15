import { useCallback, useMemo, useState } from 'react'
import { ClipboardList, Search, Send, X } from 'lucide-react'
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
import { cn } from '@/lib/class-names'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { countUnhandled, reviewEntryRef } from './orchestration-board-review-checklist'
import { useBoardReviewChecklists } from './orchestration-board-review-checklists'
import {
  collectReviewPicks,
  groupReviewByRepo,
  reviewCheckableIds,
  reviewRepoLabel,
  reviewRepoSectionKey,
  visibleReviewEntries,
  type ReviewRepoWorkspace,
  type ReviewViewFilter,
  type ReviewViewWorkspace
} from './orchestration-board-review-projects'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import { OrchestrationBoardReviewDispatchDialog } from './OrchestrationBoardReviewDispatchDialog'
import { UnimportedHint } from './OrchestrationBoardReviewChecklist'
import { OrchestrationBoardReviewSection } from './OrchestrationBoardReviewSection'
import { OrchestrationBoardReviewTree, type ReviewViewFocus } from './OrchestrationBoardReviewTree'
import { useBoardWorkspaceCatalog } from './use-orchestration-board-workspaces'

function text(zhText: string, enText: string): string {
  return (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh') ? zhText : enText
}

const NO_SELECTION: ReadonlySet<string> = new Set()

/** A workspace that left the catalog still shows its checklist, named by the file. */
function fallbackInfo(key: string, name: string): BoardWorkspaceInfo {
  return { key, name, projectName: null, path: null, comment: '', archived: false }
}

/**
 * The board's review view: every workspace's newest checklist under the repositories its entries name, with a cross-workspace
 * selection to mark as won't fix or to dispatch in segments.
 */
export function OrchestrationBoardReviewView(): React.JSX.Element {
  const api = useBoardReviewChecklists()
  const catalog = useBoardWorkspaceCatalog()
  const [filter, setFilter] = useState<ReviewViewFilter>({ showSettled: false, query: '' })
  const [focus, setFocus] = useState<ReviewViewFocus>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(NO_SELECTION)
  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION)
  const [dialogOpen, setDialogOpen] = useState(false)

  const workspaces = useMemo<ReviewViewWorkspace[]>(() => {
    if (!api) {
      return []
    }
    return api.workspaceKeys.flatMap((key) => {
      const file = api.filesOf(key)[0]
      if (!file) {
        return []
      }
      const entries = api.entriesOf(key, file)
      return [
        {
          key,
          recordKey: file.workspaceKey,
          info: catalog.byKey.get(key) ?? fallbackInfo(key, file.checklist.workspaceName),
          file,
          entries,
          unhandled: countUnhandled(entries)
        }
      ]
    })
  }, [api, catalog])
  const repos = useMemo(() => groupReviewByRepo(workspaces), [workspaces])
  // One entry per repository + workspace, so a multi-repository entry's rows share one cached list.
  const visibleBySection = useMemo(
    () =>
      new Map(
        repos.flatMap((group) =>
          group.workspaces.map((rw) => [
            reviewRepoSectionKey(group.repo, rw.key),
            visibleReviewEntries(rw, filter)
          ])
        )
      ),
    [filter, repos]
  )
  const idsBySection = useMemo(
    () =>
      new Map(
        repos.flatMap((group) =>
          group.workspaces.map((rw) => [
            reviewRepoSectionKey(group.repo, rw.key),
            reviewCheckableIds(rw, filter)
          ])
        )
      ),
    [filter, repos]
  )
  const idsOf = useCallback(
    (repo: string, rw: ReviewRepoWorkspace): readonly string[] =>
      idsBySection.get(reviewRepoSectionKey(repo, rw.key)) ?? [],
    [idsBySection]
  )
  const shown = repos
    .filter((group) => focus?.kind !== 'repo' || focus.repo === group.repo)
    .flatMap((group) =>
      group.workspaces
        .filter(
          (rw) => focus?.kind !== 'workspace' || (focus.repo === group.repo && focus.key === rw.key)
        )
        .filter(
          (rw) => (visibleBySection.get(reviewRepoSectionKey(group.repo, rw.key))?.length ?? 0) > 0
        )
        .map((rw) => ({ repo: group.repo, section: rw }))
    )
  // Picks follow the tree's order so the dispatch dialog lists workspaces the way the person sees them; a
  // workspace listed under several repositories is picked once, and selection ids carry no repository.
  const ordered = useMemo(() => {
    const byKey = new Map<string, ReviewViewWorkspace>()
    for (const group of repos) {
      for (const rw of group.workspaces) {
        byKey.set(rw.key, rw.workspace)
      }
    }
    return [...byKey.values()]
  }, [repos])
  const total = useMemo(
    () => workspaces.reduce((sum, workspace) => sum + workspace.unhandled, 0),
    [workspaces]
  )
  const picks = useMemo(() => collectReviewPicks(ordered, selected), [ordered, selected])
  const pickedCount = picks.reduce((sum, pick) => sum + pick.picked.length, 0)
  const chosenCount = picks.reduce((sum, pick) => sum + pick.chosen.length, 0)
  const hasBoardWontfix = picks.some((pick) =>
    pick.picked.some((item) => item.wontfixBy === 'board')
  )

  const check = useCallback((ids: readonly string[], checked: boolean): void => {
    setSelected((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (checked) {
          next.add(id)
        } else {
          next.delete(id)
        }
      }
      return next
    })
  }, [])

  const mark = async (wontfix: boolean): Promise<void> => {
    if (!api) {
      return
    }
    for (const { workspace, picked } of picks) {
      const refs = picked
        .filter((item) => (wontfix ? item.state !== 'wontfix' : item.wontfixBy === 'board'))
        .map((item) => reviewEntryRef(item.entry))
      if (refs.length > 0 && !(await api.mark(workspace.key, refs, wontfix))) {
        toast.error(
          text(`保存失败：${workspace.info.name}`, `Could not save: ${workspace.info.name}`)
        )
        return
      }
    }
    setSelected(NO_SELECTION)
  }

  if (!api) {
    return <div className="flex-1" />
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <UnimportedHint files={api.unimported} />
      <div
        className={cn(
          'flex shrink-0 items-center gap-3 border-b border-border py-1.5',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <div className="flex h-7 w-64 items-center gap-1.5 rounded-md border border-border bg-input/50 px-2 focus-within:ring-2 focus-within:ring-ring/40">
          <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <ImeInput
            value={filter.query}
            onChange={(event) =>
              setFilter((current) => ({ ...current, query: event.target.value }))
            }
            placeholder={text('搜索编号、标题、文件…', 'Search id, title or file…')}
            aria-label={text('搜索审查条目', 'Search review entries')}
            className="min-w-0 flex-1 bg-transparent py-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {filter.query ? (
            <button
              type="button"
              onClick={() => setFilter((current) => ({ ...current, query: '' }))}
              aria-label={text('清除搜索', 'Clear search')}
              className="cursor-pointer text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-muted-foreground">
          <Checkbox
            size="sm"
            checked={filter.showSettled}
            onCheckedChange={(value) =>
              setFilter((current) => ({ ...current, showSettled: value === true }))
            }
          />
          {text('显示已处理 / 不处理', 'Show handled / won’t fix')}
        </label>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[16.5rem_minmax(0,1fr)]">
        <OrchestrationBoardReviewTree
          repos={repos}
          total={total}
          focus={focus}
          collapsed={collapsed}
          selected={selected}
          idsOf={idsOf}
          onFocus={setFocus}
          onToggleCollapse={(key) =>
            setCollapsed((current) => {
              const next = new Set(current)
              if (!next.delete(key)) {
                next.add(key)
              }
              return next
            })
          }
          onCheck={check}
        />
        <div className="scrollbar-sleek min-h-0 overflow-y-auto">
          {shown.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
              <ClipboardList className="size-5" aria-hidden />
              {workspaces.length === 0
                ? text('还没有审查清单', 'No review checklists yet')
                : text('没有符合条件的条目', 'No matching entries')}
            </div>
          ) : (
            shown.map(({ repo, section }) => {
              const key = reviewRepoSectionKey(repo, section.key)
              return (
                <OrchestrationBoardReviewSection
                  key={key}
                  repoName={reviewRepoLabel(repo, i18n.resolvedLanguage ?? i18n.language)}
                  workspace={section.workspace}
                  alsoIn={section.alsoIn}
                  total={section.entries}
                  visible={visibleBySection.get(key) ?? []}
                  checkableIds={idsBySection.get(key) ?? []}
                  selected={selected}
                  onCheck={check}
                />
              )
            })
          )}
        </div>
      </div>
      <div
        className={cn(
          'flex shrink-0 items-center gap-2 border-t border-border py-1.5',
          RAIL_PAGE_GUTTER_X
        )}
      >
        <span className="text-xs text-muted-foreground">
          {text(
            `已选 ${pickedCount} 条 · ${picks.length} 个工作区`,
            `${pickedCount} selected · ${picks.length} workspace(s)`
          )}
        </span>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          disabled={pickedCount === 0}
          onClick={() => void mark(true)}
        >
          {text('标为不处理', 'Won’t fix')}
        </Button>
        {hasBoardWontfix ? (
          <Button size="xs" variant="ghost" onClick={() => void mark(false)}>
            {text('撤销不处理', 'Undo won’t fix')}
          </Button>
        ) : null}
        <Button size="xs" disabled={chosenCount === 0} onClick={() => setDialogOpen(true)}>
          <Send aria-hidden />
          {text(`派发所选（${chosenCount}）`, `Dispatch (${chosenCount})`)}
        </Button>
      </div>
      {dialogOpen ? (
        <OrchestrationBoardReviewDispatchDialog
          inputs={picks
            .filter((pick) => pick.chosen.length > 0)
            .map((pick) => ({
              workspace: pick.workspace.info,
              file: pick.workspace.file,
              entries: pick.chosen.map((item) => item.entry)
            }))}
          onClose={(sent) => {
            setDialogOpen(false)
            if (sent) {
              setSelected(NO_SELECTION)
            }
          }}
        />
      ) : null}
    </div>
  )
}
