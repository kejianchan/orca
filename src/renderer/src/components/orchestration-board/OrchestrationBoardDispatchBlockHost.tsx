import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  boardBlockedToastId,
  boardDispatchTargetName,
  openBoardDispatchResend,
  refreshBoardDispatches,
  useBoardDispatchRecords,
  useBoardDispatchResendId
} from './orchestration-board-dispatch-ledger'
import { OrchestrationBoardDispatchResendDialog } from './OrchestrationBoardDispatchResendDialog'

type Banner = {
  id: string
  targetName: string
  subject: string
  reason: string
  /** Blocked orchestration message only: the sender's handle and the message id. */
  from?: string
  messageId?: string
}

function BlockBanner({ banner, toastId }: { banner: Banner; toastId: string }): React.JSX.Element {
  const t = useTranslate()
  const dismiss = (): void => {
    void window.api.aiVault
      .dismissBoardDispatchBlock(banner.id)
      .catch((error: unknown) => console.warn('[orchestration-board] dismiss failed:', error))
      .finally(() => {
        toast.dismiss(toastId)
        void refreshBoardDispatches()
      })
  }
  const reason = banner.reason || t('orchestrationBoard.boardDispatch.noReason', 'No reason given')
  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border border-[var(--notice-border)] bg-[var(--notice-surface)] p-4 text-popover-foreground shadow-notice">
      <p className="text-[13px] leading-[1.45] [overflow-wrap:anywhere]">
        {banner.from && banner.messageId
          ? t(
              'orchestrationBoard.boardDispatch.banner.mailMessage',
              'The orchestration message "{{subject}}" ({{messageId}}) from {{from}} was blocked by a hook on its way into {{target}} Home Chat: {{reason}}',
              {
                subject: banner.subject,
                messageId: banner.messageId,
                from: banner.from,
                target: banner.targetName,
                reason
              }
            )
          : t(
              'orchestrationBoard.boardDispatch.banner.message',
              'The board sent "{{subject}}" to {{target}}, but a hook blocked it: {{reason}}',
              { subject: banner.subject, target: banner.targetName, reason }
            )}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={dismiss}>
          {t('orchestrationBoard.boardDispatch.banner.dismiss', 'Ignore')}
        </Button>
        <Button size="sm" onClick={() => openBoardDispatchResend(banner.id)}>
          {t('orchestrationBoard.boardDispatch.resend', 'Edit and resend')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Mounted once at the app root: keeps a banner up for every board dispatch a hook blocked (also those blocked
 * before this launch) and owns the edit-and-resend dialog the banner and the checklist rows open.
 */
export function OrchestrationBoardDispatchBlockHost(): React.JSX.Element | null {
  const records = useBoardDispatchRecords()
  const resendId = useBoardDispatchResendId()
  const shown = useRef(new Set<string>())

  useEffect(() => {
    const show = (banner: Banner): void => {
      if (shown.current.has(banner.id)) {
        return
      }
      shown.current.add(banner.id)
      const toastId = boardBlockedToastId(banner.id)
      toast.custom(() => <BlockBanner banner={banner} toastId={toastId} />, {
        id: toastId,
        duration: Infinity
      })
    }
    void refreshBoardDispatches()
    // Tests and web shells mount the app without the board's bridge.
    return window.api.aiVault?.onBoardDispatchBlocked?.((event) => {
      show({ ...event })
      void refreshBoardDispatches()
    })
  }, [])

  useEffect(() => {
    const blocked = new Set<string>()
    for (const record of records) {
      if (record.status !== 'blocked') {
        continue
      }
      blocked.add(record.id)
      if (!shown.current.has(record.id)) {
        shown.current.add(record.id)
        const toastId = boardBlockedToastId(record.id)
        const banner = {
          id: record.id,
          targetName: boardDispatchTargetName(record),
          subject: record.subject,
          reason: record.blockReason ?? '',
          from: record.mail?.from,
          messageId: record.mail?.messageId
        }
        toast.custom(() => <BlockBanner banner={banner} toastId={toastId} />, {
          id: toastId,
          duration: Infinity
        })
      }
    }
    // A dispatch sent again or dismissed elsewhere no longer needs its banner.
    for (const id of shown.current) {
      if (!blocked.has(id) && records.some((record) => record.id === id)) {
        toast.dismiss(boardBlockedToastId(id))
        shown.current.delete(id)
      }
    }
  }, [records])

  const record = resendId ? records.find((candidate) => candidate.id === resendId) : undefined
  return record ? <OrchestrationBoardDispatchResendDialog key={record.id} record={record} /> : null
}
