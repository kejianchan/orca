// Dev-only: the records the delivery-review fixtures read, in place of this computer's.
import type {
  ChatReviews,
  PendingReview
} from '../../../../../shared/session-relations/dispatch-review-types'
import type { NativeChatFileOpener } from '../links/actions/use-native-chat-file-link-click'

export const FIXTURE_NOW = Date.now()

export const FIXTURE_FILE_OPENER: NativeChatFileOpener = {
  worktreeId: 'fixture',
  worktreePath: '/example',
  resolvePath: (href) => href,
  destinationFor: () => 'editor',
  open: () => {}
}

const item = (
  dispatchId: string,
  title: string,
  extra: Partial<PendingReview> = {}
): PendingReview => ({
  dispatchId,
  title,
  awaiting: 'review',
  chatSessionId: 'fixture-chat',
  reportPath: '/example/report.md',
  endedAt: FIXTURE_NOW - 60_000,
  ...extra
})

export const FIXTURE_ITEMS = [
  item('ctx_1', 'T-12 订单导出：交付'),
  item('ctx_2', 'T-13 这是一个很长很长的任务标题，用来检查窄屏时会不会挤出去', {
    awaiting: 'reply',
    reportPath: null
  }),
  item('ctx_3', 'T-14 退款审批：交付', { chatSessionId: 'other-chat' })
]

const accepted = (at: number) => ({
  kind: 'accepted' as const,
  awaiting: 'review' as const,
  at,
  by: 'bot:Chen',
  source: 'cli' as const
})

export function stubFixtureChatReviews(chatSessionId: string, count: number): void {
  const list = FIXTURE_ITEMS.slice(0, count)
  const reviews: ChatReviews = {
    own: list.filter((entry) => entry.chatSessionId === 'fixture-chat'),
    others: list.filter((entry) => entry.chatSessionId !== 'fixture-chat'),
    moreOthers: 0,
    recorded: {
      ctx_ok: accepted(1),
      ctx_home: accepted(1),
      ctx_long: accepted(1),
      ctx_undone: null,
      ctx_need: null,
      ctx_done: accepted(2)
    }
  }
  window.api.aiVault.readChatReviews = async (args) =>
    args.chatSessionId === chatSessionId ? reviews : { ...reviews, own: [], others: [] }
  window.api.aiVault.onChatReviewsChanged = () => () => {}
  window.api.aiVault.acceptSessionRelationDispatch = async () => ({
    ok: false,
    reason: 'not_awaiting'
  })
}
