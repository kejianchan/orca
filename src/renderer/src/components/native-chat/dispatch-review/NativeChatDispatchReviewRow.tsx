import { Check, CircleCheck, CornerDownRight, MessageSquare, Undo2 } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { DispatchReviewNote } from '../../../../../shared/session-relations/dispatch-review-types'
import { useNativeChatVisualOwner } from '../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import {
  NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS,
  NATIVE_CHAT_TIMELINE_ROW_CLASS
} from '../messages/events/native-chat-timeline-row'
import { useChatReviews } from './use-chat-reviews'
import { useDispatchReviewAction } from './use-dispatch-review-action'

/**
 * Orca's own line about a delivery. The journal row never changes, so what it reads comes from the record as it
 * stands; a chat on a paired computer, or a host without records to read, draws nothing.
 */
export function NativeChatDispatchReviewRow({
  note
}: {
  note: DispatchReviewNote
}): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const chatSessionId = owner?.target.kind === 'local' ? owner.sessionId : null
  // A request for changes is a fact: nothing to read, nothing to undo.
  const asked = note.kind === 'changes'
  const record = useChatReviews(asked ? null : chatSessionId, note.dispatchId)?.recorded[
    note.dispatchId
  ]
  if (chatSessionId === null) {
    return null
  }
  if (note.kind === 'changes') {
    return <ChangesLine note={note} />
  }
  if (record === undefined) {
    return null
  }
  return <ReviewLine note={note} chatSessionId={chatSessionId} recordedAt={record?.at ?? null} />
}

function ChangesLine({ note }: { note: DispatchReviewNote }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-dispatch-review={note.kind} className={NATIVE_CHAT_TIMELINE_ROW_CLASS}>
      <span aria-hidden className={NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS}>
        <CornerDownRight className="size-3.5" />
      </span>
      <span className="shrink-0 text-xs font-medium whitespace-nowrap">
        {t('components.native-chat.dispatchReview.changes', 'Needs changes')}
      </span>
      <span title={note.title} className="flex min-w-0">
        <span className="min-w-0 truncate">{note.title}</span>
        <span className="shrink-0 whitespace-nowrap">
          {t('components.native-chat.dispatchReview.notAccepted', ', not recorded as accepted')}
        </span>
      </span>
      <InHome note={note} />
    </div>
  )
}

function InHome({ note }: { note: DispatchReviewNote }): React.JSX.Element | null {
  const t = useTranslate()
  return note.sourceChat?.home ? (
    <span className="shrink-0 whitespace-nowrap">
      · {t('components.native-chat.dispatchReview.inHome', 'in Home')}
    </span>
  ) : null
}

function ReviewLine({
  note,
  chatSessionId,
  recordedAt
}: {
  note: DispatchReviewNote
  chatSessionId: string
  recordedAt: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const { busy, failure, run } = useDispatchReviewAction(chatSessionId, note.dispatchId)
  const needsYou = note.kind === 'needs_you' && recordedAt === null
  const holds = note.kind !== 'needs_you' && recordedAt === note.at
  // A helper's question leads; the helper's name moves to the right and gives way first.
  const question = note.kind === 'needs_you' ? note.detail : undefined
  const body = question ?? note.title
  const label =
    note.kind === 'needs_you'
      ? needsYou
        ? t('components.native-chat.needsYou.tag', 'Needs you')
        : t('components.native-chat.dispatchReview.answered', 'Answered')
      : !holds
        ? t('components.native-chat.dispatchReview.undone', 'Undone')
        : note.kind === 'accepted'
          ? t('components.native-chat.dispatchReview.accepted', 'Acceptance recorded')
          : t('components.native-chat.dispatchReview.answered', 'Answered')
  return (
    <div data-dispatch-review={note.kind}>
      <div className={NATIVE_CHAT_TIMELINE_ROW_CLASS}>
        <span aria-hidden className={NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS}>
          {needsYou ? (
            <span className="size-2.5 rounded-full bg-agent-question" />
          ) : holds ? (
            <CircleCheck className="size-3.5 text-status-success" />
          ) : note.kind === 'needs_you' ? (
            <Check className="size-3.5" />
          ) : (
            <Undo2 className="size-3.5" />
          )}
        </span>
        <span
          className={cn(
            'shrink-0 text-xs font-medium whitespace-nowrap',
            needsYou && 'text-agent-question-text dark:text-agent-question',
            holds && 'text-status-success'
          )}
        >
          {label}
        </span>
        <span
          title={body}
          className={cn('min-w-0 truncate', needsYou && 'font-medium text-chat-foreground-strong')}
        >
          {body}
        </span>
        <InHome note={note} />
        {question ? (
          <span title={note.title} className="ms-auto min-w-8 shrink-[999] truncate text-xs">
            {note.title}
          </span>
        ) : null}
        {holds ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(false)}
            className="ms-auto shrink-0 cursor-pointer rounded px-1 text-xs whitespace-nowrap hover:text-chat-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default disabled:opacity-50"
          >
            {t('components.native-chat.dispatchReview.undo', 'Undo')}
          </button>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="pl-6 text-xs text-destructive">
          {failure}
        </p>
      ) : null}
    </div>
  )
}

/** Orca asking the agent once about a decision it left unrecorded; never the owner's words. */
export function NativeChatReviewReminderRow(): React.JSX.Element {
  const t = useTranslate()
  const words = t(
    'components.native-chat.dispatchReview.reminderText',
    'You seem to have given your decision, but nothing is recorded yet'
  )
  return (
    <div className={NATIVE_CHAT_TIMELINE_ROW_CLASS}>
      <span aria-hidden className={NATIVE_CHAT_TIMELINE_ICON_SLOT_CLASS}>
        <MessageSquare className="size-3.5" />
      </span>
      <span className="shrink-0 text-xs font-medium whitespace-nowrap">
        {t('components.native-chat.dispatchReview.reminder', 'Orca reminder')}
      </span>
      <span className="min-w-0">{words}</span>
    </div>
  )
}
