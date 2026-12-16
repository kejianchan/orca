import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, ClipboardList, Copy, Send } from 'lucide-react'
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type {
  ReviewChecklistFile,
  ReviewUnimportedFile
} from '../../../../shared/session-relations/review-checklist-board'
import {
  countUnhandled,
  filterBoardReviewEntries,
  groupBoardReviewEntries,
  isReviewEntrySelectable as selectable,
  isReviewEntryUnhandled,
  reviewEntryRef,
  reviewGroupLabel,
  type BoardReviewStatusFilter,
  type BoardReviewEntry
} from './orchestration-board-review-checklist'
import { useBoardReviewChecklists } from './orchestration-board-review-checklists'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import { OrchestrationBoardReviewDispatchDialog } from './OrchestrationBoardReviewDispatchDialog'
import { ReviewIdPickDialog } from './OrchestrationBoardReviewBatchDialogs'
import { ReviewFilterControls } from './OrchestrationBoardReviewFilterControls'
import { BoardReviewEntryRow } from './OrchestrationBoardReviewEntryRow'

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function text(zhText: string, enText: string): string {
  return language().toLowerCase().startsWith('zh') ? zhText : enText
}

const IMPORT_COMMAND = 'orca review-checklist import'

function reviewerName(file: ReviewChecklistFile): string {
  return file.reviewer.botName ?? text('终端会话', 'Terminal session')
}

function revisionDate(file: ReviewChecklistFile): string {
  return file.checklist.reviewedAt ?? new Date(file.createdAt).toISOString().slice(0, 10)
}

export function checklistLabel(file: ReviewChecklistFile): string {
  return `${text(`第 ${file.revision} 版`, `Rev ${file.revision}`)} · ${revisionDate(file)} · ${reviewerName(file)}`
}

export function UnimportedHint({
  files
}: {
  files: readonly ReviewUnimportedFile[]
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (files.length === 0) {
    return null
  }
  return (
    <div className="border-b border-border px-2.5 py-1.5 text-2xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex cursor-pointer items-center gap-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {open ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          {text(
            `发现 ${files.length} 个未导入的清单文件`,
            `${files.length} checklist file(s) not imported yet`
          )}
        </button>
        <Button
          size="xs"
          variant="ghost"
          className="ml-auto"
          onClick={() =>
            void window.api.ui
              .writeClipboardText(IMPORT_COMMAND)
              .then(() => toast.success(text('已复制导入命令', 'Import command copied')))
              .catch(() => toast.error(text('复制失败', 'Could not copy')))
          }
        >
          <Copy aria-hidden />
          {IMPORT_COMMAND}
        </Button>
      </div>
      {open ? (
        <ul className="mt-1 space-y-0.5 font-mono">
          {files.map((file) => (
            <li key={file.path} className="truncate" title={file.displayPath}>
              {file.displayPath}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * The workspace's review checklist under its header: entries in 严重 / 建议 / 坏味道 groups, each selectable and
 * expandable, with dispatch to a bot or a new agent and the owner's "won't fix". Hidden when the workspace has none.
 */
export function OrchestrationBoardReviewChecklist({
  workspace
}: {
  workspace: BoardWorkspaceInfo
}): React.JSX.Element | null {
  const api = useBoardReviewChecklists()
  const files = api?.filesOf(workspace.key) ?? []
  const [expanded, setExpanded] = useState(true)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [foldedGroups, setFoldedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [statusFilter, setStatusFilter] = useState<BoardReviewStatusFilter>('unhandled')
  const [keyword, setKeyword] = useState('')
  const [idPickOpen, setIdPickOpen] = useState(false)
  const [redispatch, setRedispatch] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const file = files.find((candidate) => candidate.id === pickedId) ?? files[0] ?? null
  const entries = useMemo(
    () => (api && file ? api.entriesOf(workspace.key, file) : []),
    [api, file, workspace.key]
  )
  if (!api || !file) {
    return null
  }
  const unhandled = countUnhandled(entries)
  const visible = filterBoardReviewEntries(entries, statusFilter, keyword)
  const groups = groupBoardReviewEntries(visible)
  // Any entry the board may still act on can be picked (to dispatch, or to mark / unmark won't fix); the
  // reviewer's [x] and the file's [~] are final here. Only open entries dispatch, unless re-dispatch is on.
  const dispatchable = (item: BoardReviewEntry): boolean =>
    item.state === 'open' || (redispatch && isReviewEntryUnhandled(item.state))
  const picked = entries.filter((item) => selected.has(item.entry.key) && selectable(item))
  const chosen = picked.filter(dispatchable)
  const setChecked = (keys: readonly string[], checked: boolean): void =>
    setSelected((current) => {
      const next = new Set(current)
      for (const key of keys) {
        if (checked) {
          next.add(key)
        } else {
          next.delete(key)
        }
      }
      return next
    })
  const visibleKeys = visible.filter(selectable).map((item) => item.entry.key)
  const visibleChecked = visibleKeys.filter((key) => selected.has(key)).length
  const allVisible = visibleKeys.length > 0 && visibleChecked === visibleKeys.length
  const hiddenPicked = picked.filter((item) => !visible.includes(item)).length
  const markWontfix = async (wontfix: boolean): Promise<void> => {
    const refs = entries
      .filter((item) => selected.has(item.entry.key))
      .filter((item) => (wontfix ? item.state !== 'wontfix' : item.wontfixBy === 'board'))
      .map((item) => reviewEntryRef(item.entry))
    if (refs.length === 0) {
      return
    }
    const ok = await api.mark(workspace.key, refs, wontfix)
    if (!ok) {
      toast.error(text('保存失败', 'Could not save'))
      return
    }
    setSelected(new Set())
  }
  const selectedBoardWontfix = entries.some(
    (item) => selected.has(item.entry.key) && item.wontfixBy === 'board'
  )
  const selectedAny = entries.some((item) => selected.has(item.entry.key))

  return (
    <section className="mt-3 rounded-md border border-border">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
          )}
          <ClipboardList className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {text(
            `审查清单（未处理 ${unhandled} / 共 ${entries.length}）`,
            `Review checklist (${unhandled} open / ${entries.length})`
          )}
        </button>
        {files.length > 1 ? (
          <Select
            value={file.id}
            onValueChange={(id) => {
              setPickedId(id)
              setSelected(new Set())
            }}
          >
            <SelectTrigger size="sm" density="compact" className="ml-auto h-6 w-fit">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {files.map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id}>
                  {checklistLabel(candidate)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="ml-auto truncate text-2xs text-muted-foreground">
            {checklistLabel(file)}
          </span>
        )}
      </div>
      {expanded ? (
        <div className="border-t border-border">
          <UnimportedHint files={api.unimported} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 text-2xs text-muted-foreground">
            <ReviewFilterControls
              status={statusFilter}
              onStatus={setStatusFilter}
              keyword={keyword}
              onKeyword={setKeyword}
              allChecked={allVisible}
              checkedCount={visibleChecked}
              selectableCount={visibleKeys.length}
              onToggleAll={() => setChecked(visibleKeys, !allVisible)}
              onPickById={() => setIdPickOpen(true)}
            />
            <label className="inline-flex cursor-pointer items-center gap-1">
              <Checkbox
                size="sm"
                checked={redispatch}
                onCheckedChange={(value) => setRedispatch(value === true)}
              />
              {text('允许再次派发', 'Allow re-dispatch')}
            </label>
            <span className="ml-auto truncate font-mono" title={file.sourcePath ?? undefined}>
              {file.sourcePath ?? checklistLabel(file)}
            </span>
          </div>
          {groups.length === 0 ? (
            <p className="px-2.5 pb-2 text-2xs text-muted-foreground">
              {entries.length > 0 && (statusFilter !== 'unhandled' || keyword.trim() !== '')
                ? text('没有符合筛选条件的条目', 'No entries match the filter')
                : text('没有未处理的条目', 'Nothing open')}
            </p>
          ) : null}
          {groups.map((group) => {
            const folded = foldedGroups.has(group.id)
            const keys = group.entries.filter(selectable).map((item) => item.entry.key)
            const checkedCount = keys.filter((key) => selected.has(key)).length
            const all = keys.length > 0 && checkedCount === keys.length
            let subgroup: string | null = null
            return (
              <div key={group.id} className="border-t border-border/60">
                <div className="flex items-center gap-2 px-2.5 py-1">
                  <Checkbox
                    size="sm"
                    checked={all ? true : checkedCount > 0 ? 'indeterminate' : false}
                    disabled={keys.length === 0}
                    onCheckedChange={() => setChecked(keys, !all)}
                    aria-label={text('全选本组', 'Select group')}
                  />
                  <button
                    type="button"
                    aria-expanded={!folded}
                    onClick={() =>
                      setFoldedGroups((current) => {
                        const next = new Set(current)
                        if (!next.delete(group.id)) {
                          next.add(group.id)
                        }
                        return next
                      })
                    }
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {folded ? (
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
                </div>
                {folded ? null : (
                  <ul className="px-1 pb-1">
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
                          <BoardReviewEntryRow
                            item={item}
                            workspace={workspace}
                            checked={selected.has(item.entry.key) && selectable(item)}
                            selectable={selectable(item)}
                            onCheck={(checked) => setChecked([item.entry.key], checked)}
                          />
                        </Fragment>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}
          <div className="flex items-center gap-2 border-t border-border px-2.5 py-1.5">
            <span className="text-2xs text-muted-foreground">
              {text(
                `已选 ${picked.length} 项${hiddenPicked > 0 ? `（其中 ${hiddenPicked} 项不在当前筛选中）` : ''}，可派发 ${chosen.length} 项`,
                `${picked.length} selected${hiddenPicked > 0 ? ` (${hiddenPicked} not in the current filter)` : ''}, ${chosen.length} to dispatch`
              )}
            </span>
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              disabled={!selectedAny}
              onClick={() => void markWontfix(true)}
            >
              {text('标为不处理', 'Won’t fix')}
            </Button>
            {selectedBoardWontfix ? (
              <Button size="xs" variant="ghost" onClick={() => void markWontfix(false)}>
                {text('撤销不处理', 'Undo won’t fix')}
              </Button>
            ) : null}
            <Button size="xs" disabled={chosen.length === 0} onClick={() => setDialogOpen(true)}>
              <Send aria-hidden />
              {text(`派发所选（${chosen.length}）`, `Dispatch (${chosen.length})`)}
            </Button>
          </div>
        </div>
      ) : null}
      {idPickOpen ? (
        <ReviewIdPickDialog
          entries={entries}
          onClose={() => setIdPickOpen(false)}
          onPick={(keys) => setChecked(keys, true)}
        />
      ) : null}
      {dialogOpen ? (
        <OrchestrationBoardReviewDispatchDialog
          inputs={[{ workspace, file, entries: chosen.map((item) => item.entry) }]}
          onClose={(sent) => {
            setDialogOpen(false)
            if (sent) {
              setSelected(new Set())
            }
          }}
        />
      ) : null}
    </section>
  )
}
