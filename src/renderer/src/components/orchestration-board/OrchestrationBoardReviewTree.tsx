import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { Checkbox } from '@/components/ui/checkbox'
import { i18n } from '@/i18n/i18n'
import {
  reviewCheckState,
  reviewRepoLabel,
  type ReviewRepoWorkspace,
  type ReviewViewRepo
} from './orchestration-board-review-projects'

function text(zhText: string, enText: string): string {
  return (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh') ? zhText : enText
}

/** What the right side shows: everything, one repository, or one workspace under one repository. */
export type ReviewViewFocus =
  | { kind: 'repo'; repo: string }
  | { kind: 'workspace'; repo: string; key: string }
  | null

function Count({ value }: { value: number }): React.JSX.Element {
  return (
    <span
      className={cn(
        'shrink-0 rounded px-1 text-2xs tabular-nums',
        value > 0 ? 'bg-muted text-foreground' : 'text-muted-foreground'
      )}
    >
      {value}
    </span>
  )
}

/** The left tree: repositories, their workspaces, and the unhandled count of each; a row checkbox picks its entries. */
export function OrchestrationBoardReviewTree({
  repos,
  total,
  focus,
  collapsed,
  selected,
  idsOf,
  onFocus,
  onToggleCollapse,
  onCheck
}: {
  repos: readonly ReviewViewRepo[]
  /** Unhandled entries counted once, however many repositories list them. */
  total: number
  focus: ReviewViewFocus
  collapsed: ReadonlySet<string>
  selected: ReadonlySet<string>
  /** Checkable selection ids of a workspace under a repository. */
  idsOf: (repo: string, workspace: ReviewRepoWorkspace) => readonly string[]
  onFocus: (focus: ReviewViewFocus) => void
  onToggleCollapse: (repo: string) => void
  onCheck: (ids: readonly string[], checked: boolean) => void
}): React.JSX.Element {
  const rowClass = (on: boolean): string =>
    cn(
      'flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs hover:bg-accent/50',
      on && 'bg-accent text-foreground'
    )
  return (
    <nav
      aria-label={text('仓库与工作区', 'Repositories and workspaces')}
      className="scrollbar-sleek min-h-0 overflow-y-auto border-r border-border p-2"
    >
      <button
        type="button"
        onClick={() => onFocus(null)}
        className={cn(rowClass(focus === null), 'mb-1 w-full cursor-pointer text-left')}
      >
        <span className="min-w-0 flex-1 truncate font-medium">
          {text('全部仓库', 'All repositories')}
        </span>
        <Count value={total} />
      </button>
      {repos.map(({ repo, workspaces, unhandled }) => {
        const open = !collapsed.has(repo)
        const name = reviewRepoLabel(repo, i18n.resolvedLanguage ?? i18n.language)
        const ids = workspaces.flatMap((workspace) => idsOf(repo, workspace))
        return (
          <div key={repo} className="mb-0.5">
            <div className={rowClass(focus?.kind === 'repo' && focus.repo === repo)}>
              <Checkbox
                size="sm"
                checked={reviewCheckState(ids, selected)}
                disabled={ids.length === 0}
                onCheckedChange={() => onCheck(ids, reviewCheckState(ids, selected) !== true)}
                aria-label={text(`选中 ${name} 的未处理条目`, `Select open entries of ${name}`)}
              />
              <button
                type="button"
                aria-expanded={open}
                aria-label={name}
                onClick={() => onToggleCollapse(repo)}
                className="cursor-pointer text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {open ? (
                  <ChevronDown className="size-3" aria-hidden />
                ) : (
                  <ChevronRight className="size-3" aria-hidden />
                )}
              </button>
              <button
                type="button"
                onClick={() => onFocus({ kind: 'repo', repo })}
                className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                title={name}
              >
                {name}
              </button>
              <Count value={unhandled} />
            </div>
            {open
              ? workspaces.map((entry) => {
                  const { workspace } = entry
                  const workspaceIds = idsOf(repo, entry)
                  return (
                    <div
                      key={workspace.key}
                      className={cn(
                        rowClass(
                          focus?.kind === 'workspace' &&
                            focus.repo === repo &&
                            focus.key === workspace.key
                        ),
                        'ml-5'
                      )}
                    >
                      <Checkbox
                        size="sm"
                        checked={reviewCheckState(workspaceIds, selected)}
                        disabled={workspaceIds.length === 0}
                        onCheckedChange={() =>
                          onCheck(workspaceIds, reviewCheckState(workspaceIds, selected) !== true)
                        }
                        aria-label={text(
                          `选中 ${name} 下 ${workspace.info.name} 的未处理条目`,
                          `Select open entries of ${workspace.info.name} in ${name}`
                        )}
                      />
                      <button
                        type="button"
                        onClick={() => onFocus({ kind: 'workspace', repo, key: workspace.key })}
                        className="min-w-0 flex-1 cursor-pointer truncate text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        title={workspace.info.path ?? workspace.info.name}
                      >
                        {workspace.info.name}
                      </button>
                      <Count value={entry.unhandled} />
                    </div>
                  )
                })
              : null}
          </div>
        )
      })}
    </nav>
  )
}
