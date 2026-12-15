import { useMemo, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { i18n } from '@/i18n/i18n'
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
import type { ReviewChecklistEntry } from '../../../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewDispatchTarget
} from '../../../../shared/session-relations/review-checklist-board'
import { normalizeSessionRelationWorkspaceId } from '../../../../shared/session-relations/session-relation-workspace-id'
import {
  buildReviewDispatchMessages,
  defaultReviewBotName,
  initialReviewDispatchText,
  isReviewOnlyBot,
  REVIEW_ENTRIES_PLACEHOLDER,
  reviewDispatchSubject,
  type ReviewDispatchContext
} from './orchestration-board-review-dispatch'
import { useBoardReviewChecklists } from './orchestration-board-review-checklists'
import type { BoardWorkspaceInfo } from './orchestration-board-workspace'

const WORKER_AGENTS = ['claude', 'codex'] as const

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

/** Sends the picked entries to a bot (a new chat by default) or a new agent in the workspace. */
export function OrchestrationBoardReviewDispatchDialog({
  workspace,
  file,
  entries,
  onClose
}: {
  workspace: BoardWorkspaceInfo
  file: ReviewChecklistFile
  entries: readonly ReviewChecklistEntry[]
  /** `sent`: something went out, so the selection is done with. */
  onClose: (sent: boolean) => void
}): React.JSX.Element {
  const api = useBoardReviewChecklists()
  const bots = useBots(useBotsEnabled())
  const workspaceId = normalizeSessionRelationWorkspaceId(workspace.key) ?? workspace.key
  const context: ReviewDispatchContext = useMemo(
    () => ({ file, workspaceName: workspace.name, workspaceId }),
    [file, workspace.name, workspaceId]
  )
  const defaultBot = useMemo(() => {
    const name = defaultReviewBotName(workspace.path)
    return (
      bots.find((bot) => bot.name === name) ?? bots.find((bot) => !isReviewOnlyBot(bot)) ?? null
    )
  }, [bots, workspace.path])
  const [kind, setKind] = useState<'bot' | 'worker'>(bots.length > 0 ? 'bot' : 'worker')
  const [botId, setBotId] = useState<string | null>(defaultBot?.id ?? null)
  const [chat, setChat] = useState<'new' | 'home'>('new')
  const [agent, setAgent] = useState<string>('claude')
  const [split, setSplit] = useState<'merged' | 'each'>('merged')
  const [body, setBody] = useState(() => initialReviewDispatchText(context, entries, 'merged'))
  const [sending, setSending] = useState(false)
  const bot = bots.find((candidate) => candidate.id === botId) ?? null
  const reviewOnly = kind === 'bot' && bot !== null && isReviewOnlyBot(bot)

  const changeSplit = (next: 'merged' | 'each'): void => {
    setSplit(next)
    setBody(initialReviewDispatchText(context, entries, next))
  }

  const send = async (): Promise<void> => {
    if (!api) {
      return
    }
    let target: ReviewDispatchTarget
    if (kind === 'bot') {
      if (!bot) {
        toast.error(text('请选择一个 Bot', 'Pick a bot'))
        return
      }
      target = { kind: 'bot', botId: bot.id, botName: bot.name, chat }
    } else {
      target = { kind: 'worker', agent, workspaceId }
    }
    setSending(true)
    try {
      const outcome = await api.dispatch({
        workspaceId,
        checklistPath: file.path,
        target,
        messages: buildReviewDispatchMessages(context, entries, split, body)
      })
      if (outcome.ok) {
        toast.success(text(`已派发 ${outcome.sent} 条消息`, `Sent ${outcome.sent} message(s)`))
        onClose(true)
        return
      }
      toast.error(
        text(
          `派发失败（已发出 ${outcome.sent} 条）：${outcome.reason}`,
          `Dispatch failed after ${outcome.sent} sent: ${outcome.reason}`
        )
      )
      if (outcome.sent > 0) {
        onClose(true)
      }
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose(false)}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>
            {text(`派发 ${entries.length} 项审查条目`, `Dispatch ${entries.length} review entries`)}
          </DialogTitle>
          <DialogDescription>{reviewDispatchSubject(workspace.name, entries)}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Field label={text('派给', 'Send to')}>
            <RadioGroup
              value={kind}
              onValueChange={(value) => setKind(value === 'worker' ? 'worker' : 'bot')}
              layout="inline"
            >
              <Choice value="bot" label="Bot" />
              <Choice value="worker" label={text('新建 worker（新 agent 会话）', 'New agent')} />
            </RadioGroup>
          </Field>
          {kind === 'bot' ? (
            <>
              <Field label="Bot">
                <Select value={botId ?? undefined} onValueChange={setBotId}>
                  <SelectTrigger size="sm" className="w-64">
                    <SelectValue placeholder={text('选择 Bot', 'Pick a bot')} />
                  </SelectTrigger>
                  <SelectContent>
                    {bots.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>
                        {candidate.name}
                        {candidate.id === defaultBot?.id ? text('（默认）', ' (default)') : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {reviewOnly ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-2xs text-status-warning-text">
                    <TriangleAlert className="size-3" aria-hidden />
                    {text(
                      '严谨哥只做审查、不改代码，派给它不会有人修复。',
                      'This bot only reviews and never changes code.'
                    )}
                  </p>
                ) : null}
              </Field>
              <Field label={text('投递', 'Deliver')}>
                <RadioGroup
                  value={chat}
                  onValueChange={(value) => setChat(value === 'home' ? 'home' : 'new')}
                  layout="inline"
                >
                  <Choice value="new" label={text('Bot 新会话', 'New chat')} />
                  <Choice value="home" label="Home Chat" />
                </RadioGroup>
              </Field>
            </>
          ) : (
            <Field label="Agent">
              <div className="flex items-center gap-2">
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
                <span className="truncate text-2xs text-muted-foreground" title={workspaceId}>
                  {text(`在 ${workspace.name} 中启动`, `in ${workspace.name}`)}
                </span>
              </div>
            </Field>
          )}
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
            <Textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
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
          <Button disabled={sending || !body.trim()} onClick={() => void send()}>
            {sending ? text('派发中…', 'Sending…') : text('确定派发', 'Dispatch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
