import { useState } from 'react'
import { ClipboardList, FileCode2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { getIntlLocale, i18n } from '@/i18n/i18n'
import { Checkbox } from '@/components/ui/checkbox'
import type {
  ReviewLevel,
  ReviewLocation
} from '../../../../shared/session-relations/review-checklist'
import {
  reviewLevelLabel,
  reviewStateLabel,
  type BoardReviewEntry,
  type BoardReviewEntryState
} from './orchestration-board-review-checklist'
import { useBoardReviewChecklists } from './orchestration-board-review-checklists'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import { openReviewLocation } from './orchestration-board-review-open'

const LEVEL_STYLE: Record<NonNullable<ReviewLevel> | 'none', string> = {
  P0: 'bg-destructive text-destructive-foreground',
  P1: 'bg-status-warning text-status-warning-foreground',
  P2: 'bg-status-warning-background text-status-warning-text',
  smell: 'bg-muted text-muted-foreground',
  none: 'bg-muted text-muted-foreground'
}

const STATE_STYLE: Record<BoardReviewEntryState, string> = {
  open: 'text-muted-foreground',
  dispatched: 'text-agent-working-text',
  'in-progress': 'text-agent-working-text',
  handled: 'text-status-success',
  fixed: 'text-status-success',
  wontfix: 'text-muted-foreground line-through'
}

function language(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function zh(): boolean {
  return language().toLowerCase().startsWith('zh')
}

function progressStateText(state: 'working' | 'done'): string {
  return reviewStateLabel(state === 'done' ? 'handled' : 'in-progress', language())
}

function text(zhText: string, enText: string): string {
  return zh() ? zhText : enText
}

function LocationLink({
  location,
  workspace
}: {
  location: ReviewLocation
  workspace: BoardWorkspaceInfo
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        void openReviewLocation(workspace, location).then((opened) => {
          if (!opened) {
            toast.error(text(`找不到 ${location.text}`, `Could not find ${location.text}`))
          }
        })
      }}
      title={`${location.path}${location.line ? `:${location.line}` : ''}`}
      className="inline-flex max-w-full cursor-pointer items-center gap-1 truncate rounded font-mono text-2xs text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <FileCode2 className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{location.text}</span>
    </button>
  )
}

export function BoardReviewEntryRow({
  item,
  workspace,
  alsoIn,
  checked,
  selectable,
  onCheck
}: {
  item: BoardReviewEntry
  workspace: BoardWorkspaceInfo
  /** Other repositories that list this same entry. */
  alsoIn?: readonly string[]
  checked: boolean
  selectable: boolean
  onCheck: (checked: boolean) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const { entry, state, progress } = item
  const levelClass = LEVEL_STYLE[entry.level ?? 'none']
  const first = entry.locations[0]
  return (
    <li className="rounded-md hover:bg-accent/40">
      <div className="flex items-start gap-2 px-2 py-1.5">
        <Checkbox
          size="sm"
          className="mt-1"
          checked={checked}
          disabled={!selectable}
          onCheckedChange={(value) => onCheck(value === true)}
          aria-label={entry.title}
        />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="flex items-start gap-1.5">
            <span
              className={cn(
                'mt-px shrink-0 rounded px-1 py-px text-3xs font-semibold whitespace-nowrap',
                levelClass
              )}
              title={entry.tag}
            >
              {reviewLevelLabel(entry.level, language())}
            </span>
            {entry.id ? (
              <span className="mt-px shrink-0 font-mono text-3xs text-muted-foreground">
                {entry.id}
              </span>
            ) : null}
            <span className={cn('min-w-0 flex-1 text-xs', state === 'wontfix' && 'line-through')}>
              {entry.title}
            </span>
            <span className={cn('shrink-0 text-2xs whitespace-nowrap', STATE_STYLE[state])}>
              {reviewStateLabel(state, language())}
              {progress?.itemNumber ? ` · #${progress.itemNumber}` : ''}
            </span>
          </span>
        </button>
      </div>
      {first || alsoIn?.length || entry.reposSource === 'derived' ? (
        <div className="-mt-1 flex min-w-0 items-center gap-2 pr-2 pb-1 pl-7">
          {first ? <LocationLink location={first} workspace={workspace} /> : null}
          {entry.reposSource === 'derived' ? (
            <span
              className="shrink-0 rounded bg-muted px-1 text-3xs text-muted-foreground"
              title={text(
                '清单未写仓库，由 Orca 按路径 / 文件 / 小节推导',
                'The checklist names no repository; Orca derived it from paths, files and sections'
              )}
            >
              {text('推导', 'Derived')}
            </span>
          ) : null}
          {alsoIn?.length ? (
            <span className="shrink-0 rounded bg-muted px-1 text-3xs text-muted-foreground">
              {text(`也在 ${alsoIn.join('、')}`, `Also in ${alsoIn.join(', ')}`)}
            </span>
          ) : null}
        </div>
      ) : null}
      {open ? (
        <div className="space-y-1.5 pr-2 pb-2 pl-7">
          {entry.tag !== entry.level ? (
            <p className="text-2xs text-muted-foreground">[{entry.tag}]</p>
          ) : null}
          {entry.body ? (
            <pre className="rounded bg-muted/50 px-2 py-1.5 font-sans text-2xs whitespace-pre-wrap text-foreground/90">
              {entry.body}
            </pre>
          ) : null}
          {entry.locations.length > 1 ? (
            <div className="flex flex-col items-start gap-0.5">
              {entry.locations.slice(1).map((location) => (
                <LocationLink key={location.text} location={location} workspace={workspace} />
              ))}
            </div>
          ) : null}
          {progress ? (
            <p className="text-2xs text-muted-foreground">
              {progress.source === 'item'
                ? `${text('关联 Item', 'Item')} #${progress.itemNumber ?? ''} ${progress.itemTitle ?? ''}（${progressStateText(progress.state)}）`
                : `${text('回报：', 'Reported: ')}${progress.by ?? text('终端会话', 'Terminal session')} · ${progressStateText(progress.state)} · ${new Date(progress.at).toLocaleString(getIntlLocale())}${progress.itemNumber ? ` · Item #${progress.itemNumber}` : ''}${progress.note ? ` · ${progress.note}` : ''}`}
            </p>
          ) : null}
          {item.record?.dispatches.length ? (
            <p className="text-2xs text-muted-foreground">
              {text('派发记录：', 'Dispatched: ')}
              {item.record.dispatches
                .map((dispatch) =>
                  dispatch.target.kind === 'bot'
                    ? `${dispatch.target.botName} · ${new Date(dispatch.at).toLocaleString(getIntlLocale())}`
                    : `${dispatch.target.agent} · ${new Date(dispatch.at).toLocaleString(getIntlLocale())}`
                )
                .join('；')}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

/** The workspace list's count of unhandled entries in the newest checklist; nothing when it has none. */
export function BoardReviewUnhandledBadge({
  workspaceKey
}: {
  workspaceKey: string
}): React.JSX.Element | null {
  const api = useBoardReviewChecklists()
  const count = api?.unhandledOf(workspaceKey) ?? null
  if (!count) {
    return null
  }
  return (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1 text-2xs text-muted-foreground"
      title={text(`审查清单未处理 ${count} 项`, `${count} open review entries`)}
    >
      <ClipboardList className="size-3" aria-hidden />
      {count}
    </span>
  )
}
