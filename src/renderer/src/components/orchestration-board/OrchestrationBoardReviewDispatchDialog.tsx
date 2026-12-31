import { useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { ReviewChecklistEntry } from '#shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewDispatchTarget
} from '#shared/session-relations/review-checklist-board'
import {
  defaultReviewBotId,
  reviewProjectOf
} from '#shared/session-relations/review-checklist-projects'
import { normalizeSessionRelationWorkspaceId } from '#shared/session-relations/session-relation-workspace-id'
import { isReviewOnlyBot, REVIEW_ENTRIES_PLACEHOLDER } from './orchestration-board-review-dispatch'
import {
  buildReviewUnitArgs,
  initialReviewUnitText,
  mergeableReviewGroups,
  planReviewDispatchUnits,
  reviewUnitEntryCount,
  reviewUnitLabel,
  type ReviewDispatchSegment,
  type ReviewSplit
} from './orchestration-board-review-dispatch-plan'
import { whileBusy } from './orchestration-board-busy'
import { projectRecordKeys } from './orchestration-board-review-projects'
import { useBoardReviewChecklists } from './orchestration-board-review-checklists'
import { useReviewProjectSources } from './use-orchestration-board-review-projects'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'
import { ReviewDispatchSegmentRows } from './OrchestrationBoardReviewDispatchSegments'

const WORKER_AGENTS = ['claude', 'codex'] as const
const NO_MERGE: ReadonlySet<string> = new Set()

function text(zhText: string, enText: string): string {
  return (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('zh') ? zhText : enText
}

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-2">
      <span className="pt-1 text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

function Choice({ value, label }: { value: string; label: string }): React.JSX.Element {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
      <RadioGroupItem value={value} />
      {label}
    </label>
  )
}

/** One workspace's picked entries as the dialog takes them. */
export type ReviewDispatchInput = {
  workspace: BoardWorkspaceInfo
  file: ReviewChecklistFile
  entries: readonly ReviewChecklistEntry[]
}

/**
 * Sends the picked entries to bots (a new chat by default) or new agents: one segment per workspace, each with the
 * bot its project defaults to; same-project same-bot segments can go as one message, a worker takes one workspace.
 */
export function OrchestrationBoardReviewDispatchDialog({
  inputs,
  onClose
}: {
  inputs: readonly ReviewDispatchInput[]
  /** `sent`: something went out, so the selection is done with. */
  onClose: (sent: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const api = useBoardReviewChecklists()
  const bots = useBots(useBotsEnabled())
  const sources = useReviewProjectSources()
  const homeDir = api?.homeDir
  const recordKeys = api?.recordKeys
  const state = api?.state
  const segments = useMemo<ReviewDispatchSegment[]>(
    () =>
      inputs.map(({ workspace, file, entries }) => ({
        key: workspace.key,
        context: {
          file,
          workspaceName: workspace.name,
          workspaceId: normalizeSessionRelationWorkspaceId(workspace.key) ?? workspace.key,
          ...(homeDir ? { homeDir } : {})
        },
        file,
        entries,
        project: reviewProjectOf(file.workspaceKey, sources)
      })),
    [homeDir, inputs, sources]
  )
  const defaultBotIds = useMemo(() => {
    const byProject = new Map<string, string | null>()
    for (const { project } of segments) {
      if (!byProject.has(project.key)) {
        byProject.set(
          project.key,
          defaultReviewBotId({
            project,
            bots,
            state: state ?? {},
            workspaceKeys: projectRecordKeys(project, recordKeys ?? [], sources)
          })
        )
      }
    }
    return byProject
  }, [recordKeys, state, bots, segments, sources])
  const defaultBotIdOf = (segment: ReviewDispatchSegment): string | null =>
    defaultBotIds.get(segment.project.key) ?? null

  const [kind, setKind] = useState<'bot' | 'worker'>(bots.length > 0 ? 'bot' : 'worker')
  const [botPicks, setBotPicks] = useState<Readonly<Record<string, string>>>({})
  const [chat, setChat] = useState<'new' | 'home'>('new')
  const [agent, setAgent] = useState<string>('claude')
  const [split, setSplit] = useState<ReviewSplit>('merged')
  const [merged, setMerged] = useState<ReadonlySet<string>>(NO_MERGE)
  const [bodies, setBodies] = useState<Readonly<Record<string, string>>>({})
  const [activeId, setActiveId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const botIdOf = (segment: ReviewDispatchSegment): string | null =>
    botPicks[segment.key] ?? defaultBotIdOf(segment)

  // Merging needs one bot and whole-checklist messages; a worker or a per-entry split sends segment by segment.
  const mergeAllowed = kind === 'bot' && split === 'merged'
  const mergeGroups = mergeAllowed ? mergeableReviewGroups(segments, botIdOf) : new Map()
  const units = planReviewDispatchUnits(segments, botIdOf, mergeAllowed ? merged : NO_MERGE)
  const active = units.find((unit) => unit.id === activeId) ?? units[0]!
  const bodyOf = (unit: (typeof units)[number]): string =>
    bodies[unit.id] ?? initialReviewUnitText(unit, split)
  const totalEntries = segments.reduce((sum, segment) => sum + segment.entries.length, 0)
  const missingBot = kind === 'bot' && segments.some((segment) => botIdOf(segment) === null)
  const reviewOnlyBots = new Set(bots.filter(isReviewOnlyBot).map((bot) => bot.id))
  const reviewOnly =
    kind === 'bot' && segments.some((segment) => reviewOnlyBots.has(botIdOf(segment) ?? ''))

  const changeSplit = (next: ReviewSplit): void => {
    setSplit(next)
    setBodies({})
  }

  const send = async (): Promise<void> => {
    if (!api) {
      return
    }
    if (kind === 'bot' && units.some((unit) => !bots.some((bot) => bot.id === unit.botId))) {
      toast.error(text('请为每个工作区选择 Bot', 'Pick a bot for every workspace'))
      return
    }
    await whileBusy(setSending, async () => {
      const done: string[] = []
      let sentMessages = 0
      for (const [index, unit] of units.entries()) {
        const bot = bots.find((candidate) => candidate.id === unit.botId)
        const target: ReviewDispatchTarget =
          kind === 'bot' && bot
            ? { kind: 'bot', botId: bot.id, botName: bot.name, chat }
            : { kind: 'worker', agent, workspaceId: unit.segments[0]!.context.workspaceId }
        const outcome = await api.dispatch(buildReviewUnitArgs(unit, target, split, bodyOf(unit)))
        sentMessages += outcome.sent
        if (!outcome.ok) {
          const rest = units.slice(index + 1).map(reviewUnitLabel)
          toast.error(
            text(
              `派发中断：${reviewUnitLabel(unit)} 失败（${outcome.reason}）。已发：${done.join('、') || '无'}；未发：${[reviewUnitLabel(unit), ...rest].join('、')}`,
              `Dispatch stopped at ${reviewUnitLabel(unit)} (${outcome.reason}). Sent: ${done.join(', ') || 'none'}; not sent: ${[reviewUnitLabel(unit), ...rest].join(', ')}`
            ),
            { duration: 12_000 }
          )
          if (sentMessages > 0) {
            onClose(true)
          }
          return
        }
        done.push(reviewUnitLabel(unit))
      }
      toast.success(text(`已派发 ${sentMessages} 条消息`, `Sent ${sentMessages} message(s)`))
      onClose(true)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose(false)}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>
            {text(
              `派发 ${totalEntries} 项审查条目${segments.length > 1 ? `（${segments.length} 个工作区）` : ''}`,
              `Dispatch ${totalEntries} review entries${segments.length > 1 ? ` (${segments.length} workspaces)` : ''}`
            )}
          </DialogTitle>
          <DialogDescription>
            {units.length > 1
              ? text(`共 ${units.length} 次派发`, `${units.length} dispatches`)
              : reviewUnitLabel(units[0]!)}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Field label={text('派给', 'Send to')}>
            <RadioGroup
              value={kind}
              onValueChange={(value) => setKind(value === 'worker' ? 'worker' : 'bot')}
              layout="inline"
            >
              <Choice
                value="bot"
                label={t('orchestrationBoard.reviewDialogs.dispatchBot', 'Bot')}
              />
              <Choice
                value="worker"
                label={text('每个工作区起一个 worker', 'One new agent per workspace')}
              />
            </RadioGroup>
          </Field>
          {kind === 'bot' ? (
            <Field label={text('投递', 'Deliver')}>
              <RadioGroup
                value={chat}
                onValueChange={(value) => setChat(value === 'home' ? 'home' : 'new')}
                layout="inline"
              >
                <Choice value="new" label={text('Bot 新会话', 'New chat')} />
                <Choice
                  value="home"
                  label={t('orchestrationBoard.reviewDialogs.dispatchHomeChat', 'Home Chat')}
                />
              </RadioGroup>
            </Field>
          ) : (
            <Field label={t('orchestrationBoard.reviewDialogs.dispatchAgent', 'Agent')}>
              <Select value={agent} onValueChange={setAgent}>
                <SelectTrigger size="sm" className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WORKER_AGENTS.map((candidate) => (
                    <SelectItem key={candidate} value={candidate}>
                      {candidate}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field label={text('目标', 'Targets')}>
            <ReviewDispatchSegmentRows
              segments={segments}
              bots={bots}
              kind={kind}
              botIdOf={botIdOf}
              defaultBotIdOf={defaultBotIdOf}
              onPickBot={(segment, botId) =>
                setBotPicks((current) => ({ ...current, [segment.key]: botId }))
              }
              onPickAllBots={(botId) =>
                setBotPicks(Object.fromEntries(segments.map((segment) => [segment.key, botId])))
              }
              mergeGroups={mergeGroups}
              merged={merged}
              onToggleMerge={(groupId, on) =>
                setMerged((current) => {
                  const next = new Set(current)
                  if (on) {
                    next.add(groupId)
                  } else {
                    next.delete(groupId)
                  }
                  return next
                })
              }
            />
            {reviewOnly ? (
              <p className="mt-1 inline-flex items-center gap-1 text-2xs text-status-warning-text">
                <TriangleAlert className="size-3" aria-hidden />
                {text(
                  '严谨哥只做审查、不改代码，派给它不会有人修复。',
                  'This bot only reviews and never changes code.'
                )}
              </p>
            ) : null}
            {kind === 'bot' && split === 'each' && segments.length > 1 ? (
              <p className="mt-1 text-2xs text-muted-foreground">
                {text(
                  '每条一个任务时不能合并多个工作区。',
                  'Per-entry tasks cannot merge workspaces.'
                )}
              </p>
            ) : null}
            {missingBot ? (
              <p className="mt-1 text-2xs text-muted-foreground">
                {text('没有可预选的 Bot，请手动选择。', 'No default bot; pick one.')}
              </p>
            ) : null}
          </Field>
          <Field label={text('拆分', 'Split')}>
            <RadioGroup
              value={split}
              onValueChange={(value) => changeSplit(value === 'each' ? 'each' : 'merged')}
              layout="inline"
            >
              <Choice value="merged" label={text('合并为一个任务', 'One task')} />
              <Choice value="each" label={text('每条一个任务', 'One task per entry')} />
            </RadioGroup>
          </Field>
          <Field label={text('内容', 'Message')}>
            {units.length > 1 ? (
              <div role="tablist" className="mb-1 flex flex-wrap gap-1">
                {units.map((unit) => (
                  <button
                    key={unit.id}
                    type="button"
                    role="tab"
                    aria-selected={unit.id === active.id}
                    onClick={() => setActiveId(unit.id)}
                    className={cn(
                      'inline-flex h-6 max-w-64 cursor-pointer items-center gap-1 truncate rounded-full border px-2.5 text-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      unit.id === active.id
                        ? 'border-foreground/30 bg-accent text-foreground'
                        : 'border-border text-muted-foreground hover:bg-accent/60'
                    )}
                  >
                    {reviewUnitLabel(unit)}
                    <span className="text-muted-foreground">{reviewUnitEntryCount(unit)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <Textarea
              value={bodyOf(active)}
              onChange={(event) =>
                setBodies((current) => ({ ...current, [active.id]: event.target.value }))
              }
              variant="code"
              className="h-72"
              spellCheck={false}
            />
            {split === 'each' ? (
              <p className="mt-1 text-2xs text-muted-foreground">
                {text(
                  `每条单独发送，${REVIEW_ENTRIES_PLACEHOLDER} 处替换为该条内容。`,
                  `One message per entry; ${REVIEW_ENTRIES_PLACEHOLDER} becomes that entry.`
                )}
              </p>
            ) : null}
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={sending} onClick={() => onClose(false)}>
            {text('取消', 'Cancel')}
          </Button>
          <Button
            disabled={sending || units.some((unit) => !bodyOf(unit).trim())}
            onClick={() => void send()}
          >
            {sending ? text('派发中…', 'Sending…') : text('确定派发', 'Dispatch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
