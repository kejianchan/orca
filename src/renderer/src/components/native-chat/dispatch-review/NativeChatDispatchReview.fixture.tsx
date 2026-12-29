import { defineFixture } from '../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { DispatchReviewNote } from '../../../../../shared/session-relations/dispatch-review-types'
import { NativeChatVisualOwnerContext } from '../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import {
  NativeChatDispatchReviewRow,
  NativeChatReviewReminderRow
} from './NativeChatDispatchReviewRow'
import { stubFixtureChatReviews } from './dispatch-review-fixture-state'

const OWNER = {
  target: { kind: 'local' as const },
  sessionId: 'fixture-chat',
  worktreeId: 'fixture'
}

const note = (
  dispatchId: string,
  kind: DispatchReviewNote['kind'],
  title: string,
  extra: Partial<DispatchReviewNote> = {}
): DispatchReviewNote => ({ dispatchId, kind, title, at: 1, ...extra })

const NOTES = [
  note('ctx_ok', 'accepted', 'T-12 订单导出：交付'),
  note('ctx_home', 'accepted', 'T-12 订单导出：交付', {
    sourceChat: { chatId: 'home', home: true }
  }),
  note('ctx_long', 'answered', '导出超过 5 万行时分文件还是直接拒绝，这个标题特别长需要截断'),
  note('ctx_undone', 'accepted', 'T-11 库存盘点：交付'),
  note('ctx_need', 'needs_you', '导出超过 5 万行：分文件，还是直接拒绝？'),
  note('ctx_done', 'needs_you', '旧订单没有币种：留空，还是按人民币？'),
  note('ctx_changes', 'changes', 'T-12 订单导出：交付'),
  note('ctx_need', 'needs_you', '验收用例（Oracle）', {
    detail: '导出超过 5 万行：分文件，还是直接拒绝？'
  }),
  note('ctx_done', 'needs_you', '代码审查', { detail: '旧订单没有币种：留空，还是按人民币？' })
]

function rows(width: number) {
  return defineFixture({
    width,
    setup: () => stubFixtureChatReviews('fixture-chat', 0),
    render: () => (
      <NativeChatVisualOwnerContext value={OWNER}>
        <div className="flex flex-col gap-1.5 bg-chat-canvas p-3 text-sm text-chat-foreground">
          <NativeChatReviewReminderRow />
          {NOTES.map((entry) => (
            <NativeChatDispatchReviewRow key={`${entry.dispatchId}:${entry.title}`} note={entry} />
          ))}
        </div>
      </NativeChatVisualOwnerContext>
    ),
    interact: async () => {
      await setRendererUiLanguage('zh')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  })
}

export const rows320 = rows(320)
export const rows390 = rows(390)
export const rows720 = rows(720)
