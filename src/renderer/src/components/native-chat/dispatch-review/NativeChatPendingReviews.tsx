import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useBotChatTree } from '@/components/bots/chat-tree/use-bot-chat-tree'
import { formatBoardAgo } from '@/components/orchestration-board/orchestration-board-format'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PendingReview } from '../../../../../shared/session-relations/dispatch-review-types'
import { createNativeChatFileHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { useNativeChatFileOpen } from '../links/actions/native-chat-link-click-context'
import { useChatReviews } from './use-chat-reviews'
import { useDispatchReviewAction } from './use-dispatch-review-action'

/** Up to this many items each show; more fold into one line. */
const SHOWN_UNFOLDED = 2

/** The tray rows above the composer for what this chat (for Home, every chat) still waits on the owner for. */
export function NativeChatPendingReviews({
  target,
  sessionId,
  bot
}: {
  target: RuntimeClientTarget
  sessionId: string
  bot: Bot | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const chatSessionId = target.kind === 'local' ? sessionId : null
  const reviews = useChatReviews(chatSessionId)
  const [open, setOpen] = useState(false)
  if (!reviews || chatSessionId === null) {
    return null
  }
  const items = [...reviews.own, ...reviews.others]
  if (items.length === 0) {
    return null
  }
  const count = items.length + reviews.moreOthers
  const folds = count > SHOWN_UNFOLDED
  const title = items.every((item) => item.awaiting === 'reply')
    ? t('components.native-chat.dispatchReview.countReply', '{{count}} waiting for your reply', {
        count
      })
    : t('components.native-chat.dispatchReview.countReview', '{{count}} waiting for your review', {
        count
      })
  const ownIds = new Set(reviews.own.map((item) => item.dispatchId))
  return (
    <div
      data-composer-tray-row=""
      data-native-chat-pending-reviews=""
      className="text-xs text-muted-foreground"
    >
      {folds ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-warning" />
          <span className="min-w-0 flex-1 truncate font-medium text-status-warning-text">
            {title}
          </span>
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          />
        </button>
      ) : null}
      {!folds || open ? (
        <ul className={cn(folds && 'scrollbar-sleek max-h-[35cqh] overflow-y-auto')}>
          {items.map((item) => (
            <PendingReviewRow
              key={item.dispatchId}
              item={item}
              chatSessionId={chatSessionId}
              bot={bot}
              elsewhere={!ownIds.has(item.dispatchId)}
            />
          ))}
          {reviews.moreOthers > 0 ? (
            <li className="py-1 pr-3 pl-7">
              {t('components.native-chat.dispatchReview.more', '{{count}} more in other chats', {
                count: reviews.moreOthers
              })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  )
}

function OtherChatName({ bot, chatId }: { bot: Bot | null; chatId: string }): React.JSX.Element {
  const t = useTranslate()
  const chat = useBotChatTree(bot).chats.find((entry) => entry.chatId === chatId)
  return (
    <>
      {chat?.title
        ? t('components.native-chat.dispatchReview.fromChat', 'From “{{name}}”', {
            name: chat.title
          })
        : t('components.native-chat.dispatchReview.fromOtherChat', 'From another chat')}
    </>
  )
}

function PendingReviewRow({
  item,
  chatSessionId,
  bot,
  elsewhere
}: {
  item: PendingReview
  chatSessionId: string
  bot: Bot | null
  elsewhere: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { busy, failure, run } = useDispatchReviewAction(chatSessionId, item.dispatchId)
  const opener = useNativeChatFileOpen()
  const href = item.reportPath ? createNativeChatFileHref(item.reportPath, 'literal') : null
  const reply = item.awaiting === 'reply'
  const now = useNow(60_000)
  return (
    <li className="py-1.5 pr-3 pl-3">
      <div className="flex items-center gap-2">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-warning" />
        <span className="shrink-0 font-medium whitespace-nowrap text-status-warning-text">
          {reply
            ? t('components.native-chat.dispatchReview.waitingReply', 'Needs your reply')
            : t('components.native-chat.dispatchReview.waitingReview', 'Needs your review')}
        </span>
        <span className="min-w-0 flex-1 truncate" title={item.title}>
          {item.title}
        </span>
        <span className="max-w-[35%] shrink-0 truncate">
          {elsewhere ? (
            <OtherChatName bot={bot} chatId={item.chatSessionId} />
          ) : (
            formatBoardAgo(item.endedAt, now)
          )}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4">
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => void run(true)}
        >
          {reply
            ? t('components.native-chat.dispatchReview.markAnswered', 'Mark as answered')
            : t('components.native-chat.dispatchReview.markAccepted', 'Mark as accepted')}
        </Button>
        {href && opener ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => opener.open(href, { destination: opener.destinationFor(href) })}
          >
            {t('components.native-chat.dispatchReview.openReport', 'View delivery report')}
          </Button>
        ) : null}
      </div>
      {failure ? (
        <p role="alert" className="mt-1 pl-4 text-destructive">
          {failure}
        </p>
      ) : null}
    </li>
  )
}
