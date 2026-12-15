import { Fragment, memo, useCallback, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { i18n } from '@/i18n/i18n'
import { Checkbox } from '@/components/ui/checkbox'
import {
  countUnhandled,
  groupBoardReviewEntries,
  reviewGroupLabel,
  type BoardReviewEntry
} from './orchestration-board-review-checklist'
import {
  isReviewEntrySelectable,
  reviewCheckState,
  reviewSelectionId,
  type ReviewViewWorkspace
} from './orchestration-board-review-projects'
import { checklistLabel } from './OrchestrationBoardReviewChecklist'
import { BoardReviewEntryRow } from './OrchestrationBoardReviewEntryRow'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function text(zhText: string, enText: string): string {
  return language().toLowerCase().startsWith('zh') ? zhText : enText
}

type RowProps = {
  item: BoardReviewEntry
  workspace: BoardWorkspaceInfo
  workspaceKey: string
  alsoIn: readonly string[] | undefined
  checked: boolean
  onCheck: (id: string, checked: boolean) => void
}

// Memoised so ticking one entry among thousands re-renders only that row.
const SectionRow = memo(function SectionRow({
  item,
  workspace,
  workspaceKey,
  alsoIn,
  checked,
  onCheck
}: RowProps): React.JSX.Element {
  const id = reviewSelectionId(workspaceKey, item.entry.key)
  return (
    <BoardReviewEntryRow
      item={item}
      workspace={workspace}
      alsoIn={alsoIn}
      checked={checked}
      selectable={isReviewEntrySelectable(item)}
      onCheck={(value) => onCheck(id, value)}
    />
  )
})

/** `已修 x / 新增 y` against the previous revision; nothing for a first revision. */
function deltaText(workspace: ReviewViewWorkspace): string | null {
  const delta = workspace.file.delta
  if (!delta) {
    return null
  }
  return text(
    `复审：已修 ${delta.fixed.length} / 新增 ${delta.added.length}`,
    `Re-review: ${delta.fixed.length} fixed / ${delta.added.length} new`
  )
}

/** One workspace's newest checklist under one repository: a header naming repository, revision, date, reviewer and re-review summary, then its entries. */
export const OrchestrationBoardReviewSection = memo(function OrchestrationBoardReviewSection({
  repoName,
  workspace,
  alsoIn,
  total,
  visible,
  checkableIds,
  selected,
  onCheck
}: {
  repoName: string
  workspace: ReviewViewWorkspace
  /** Entry key → the other repositories that list the same entry. */
  alsoIn: ReadonlyMap<string, readonly string[]>
  /** The workspace's entries in this repository, for the header counts. */
  total: readonly BoardReviewEntry[]
  /** The entries the filter lets through. */
  visible: readonly BoardReviewEntry[]
  checkableIds: readonly string[]
  selected: ReadonlySet<string>
  onCheck: (ids: readonly string[], checked: boolean) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(true)
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const groups = useMemo(() => groupBoardReviewEntries(visible), [visible])
  const delta = deltaText(workspace)
  const state = reviewCheckState(checkableIds, selected)
  const onRowCheck = useCallback(
    (id: string, checked: boolean): void => onCheck([id], checked),
    [onCheck]
  )
  return (
    <section className="border-b border-border">
      <div className="sticky top-0 z-10 flex items-center gap-2 bg-background px-3 py-1.5">
        <Checkbox
          size="sm"
          checked={state}
          disabled={checkableIds.length === 0}
          onCheckedChange={() => onCheck(checkableIds, state !== true)}
          aria-label={text(
            `选中 ${workspace.info.name} 的未处理条目`,
            `Select open entries of ${workspace.info.name}`
          )}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          )}
          <span className="truncate">
            {repoName} › {workspace.info.name}
          </span>
        </button>
        <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
          {checklistLabel(workspace.file)}
          {delta ? ` · ${delta}` : ''}
        </span>
        <span className="shrink-0 text-2xs text-muted-foreground">
          {text(
            `未处理 ${countUnhandled(total)} / ${total.length}`,
            `${countUnhandled(total)} open / ${total.length}`
          )}
        </span>
      </div>
      {open
        ? groups.map((group) => {
            const groupFolded = folded.has(group.id)
            let subgroup: string | null = null
            return (
              <div key={group.id}>
                <button
                  type="button"
                  aria-expanded={!groupFolded}
                  onClick={() =>
                    setFolded((current) => {
                      const next = new Set(current)
                      if (!next.delete(group.id)) {
                        next.add(group.id)
                      }
                      return next
                    })
                  }
                  className="ml-3 inline-flex cursor-pointer items-center gap-1 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {groupFolded ? (
                    <ChevronRight className="size-3" aria-hidden />
                  ) : (
                    <ChevronDown className="size-3" aria-hidden />
                  )}
                  {reviewGroupLabel(group.id, language())}
                  <span className="text-2xs font-normal text-muted-foreground">
                    {text(
                      `未处理 ${group.unhandled} / ${group.entries.length}`,
                      `${group.unhandled} open / ${group.entries.length}`
                    )}
                  </span>
                </button>
                {groupFolded ? null : (
                  <ul className="px-2 pb-1">
                    {group.entries.map((item) => {
                      const heading =
                        item.entry.subgroup && item.entry.subgroup !== subgroup
                          ? item.entry.subgroup
                          : null
                      subgroup = item.entry.subgroup
                      return (
                        <Fragment key={item.entry.key}>
                          {heading ? (
                            <li className="list-none px-2 pt-1.5 pb-0.5 text-2xs font-medium text-muted-foreground">
                              {heading}
                            </li>
                          ) : null}
                          <SectionRow
                            item={item}
                            workspace={workspace.info}
                            workspaceKey={workspace.key}
                            alsoIn={alsoIn.get(item.entry.key)}
                            checked={selected.has(reviewSelectionId(workspace.key, item.entry.key))}
                            onCheck={onRowCheck}
                          />
                        </Fragment>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })
        : null}
    </section>
  )
})
