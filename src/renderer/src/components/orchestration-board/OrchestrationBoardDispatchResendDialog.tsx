import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '#shared/errors/error-message'
import type { BoardDispatchRecord } from '#shared/session-relations/board-dispatch'
import { replaceHomePrefix } from '#shared/session-relations/review-checklist-home-path'
import {
  boardBlockedToastId,
  boardDispatchTargetName,
  closeBoardDispatchResend,
  refreshBoardDispatches
} from './orchestration-board-dispatch-ledger'
import { whileBusy } from './orchestration-board-busy'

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

/** Shows a blocked board dispatch with its text for the owner to change, then sends it to the same target again. */
export function OrchestrationBoardDispatchResendDialog({
  record
}: {
  record: BoardDispatchRecord
}): React.JSX.Element {
  const t = useTranslate()
  const [subject, setSubject] = useState(record.subject)
  const [body, setBody] = useState(record.text)
  const [homeDir, setHomeDir] = useState<string | undefined>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api.aiVault
      .listReviewChecklists()
      .then((result) => {
        if (!cancelled) {
          setHomeDir(result.homeDir)
        }
      })
      .catch((failure: unknown) =>
        console.warn('[orchestration-board] home dir unavailable:', failure)
      )
    return () => {
      cancelled = true
    }
  }, [])

  const send = async (): Promise<void> => {
    setError(null)
    await whileBusy(setSending, async () => {
      try {
        const outcome = await window.api.aiVault.resendBoardDispatch({
          id: record.id,
          subject,
          text: body
        })
        if (!outcome.ok) {
          setError(outcome.reason)
          return
        }
        toast.success(t('orchestrationBoard.boardDispatch.toast.resent', 'Sent again'))
        toast.dismiss(boardBlockedToastId(record.id))
        await refreshBoardDispatches()
        closeBoardDispatchResend()
      } catch (failure) {
        setError(errorMessage(failure))
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && closeBoardDispatchResend()}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>
            {t('orchestrationBoard.boardDispatch.resend', 'Edit and resend')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'orchestrationBoard.boardDispatch.dialog.description',
              'A hook blocked this message. Change it so the hook lets it through, then send it again.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {record.mail ? (
            <>
              <Field label={t('orchestrationBoard.boardDispatch.dialog.from', 'From')}>
                <span className="text-xs [overflow-wrap:anywhere]">{record.mail.from}</span>
              </Field>
              <Field label={t('orchestrationBoard.boardDispatch.dialog.messageId', 'Message ID')}>
                <span className="text-xs [overflow-wrap:anywhere]">{record.mail.messageId}</span>
              </Field>
            </>
          ) : null}
          <Field label={t('orchestrationBoard.boardDispatch.dialog.target', 'Send to')}>
            <span className="text-xs">
              {record.mail
                ? t('orchestrationBoard.boardDispatch.dialog.homeChat', '{{target}} Home Chat', {
                    target: boardDispatchTargetName(record)
                  })
                : boardDispatchTargetName(record)}
            </span>
          </Field>
          <Field label={t('orchestrationBoard.boardDispatch.dialog.reason', 'Blocked')}>
            <p className="text-xs text-destructive [overflow-wrap:anywhere]">
              {record.blockReason ||
                t('orchestrationBoard.boardDispatch.noReason', 'No reason given')}
            </p>
          </Field>
          <Field label={t('orchestrationBoard.boardDispatch.dialog.subject', 'Subject')}>
            <Input value={subject} onChange={(event) => setSubject(event.target.value)} />
          </Field>
          <Field label={t('orchestrationBoard.boardDispatch.dialog.text', 'Message')}>
            <Textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              variant="code"
              className="h-72"
              spellCheck={false}
            />
            <Button
              variant="ghost"
              size="sm"
              className="mt-1"
              disabled={!homeDir}
              onClick={() => {
                if (homeDir) {
                  setSubject((current) => replaceHomePrefix(current, homeDir))
                  setBody((current) => replaceHomePrefix(current, homeDir))
                }
              }}
            >
              {t(
                'orchestrationBoard.boardDispatch.dialog.tilde',
                'Replace the home directory with ~'
              )}
            </Button>
          </Field>
          {error ? (
            <p className="text-xs text-destructive [overflow-wrap:anywhere]">
              {t('orchestrationBoard.boardDispatch.dialog.failed', 'Could not send: {{reason}}', {
                reason: error
              })}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={sending} onClick={closeBoardDispatchResend}>
            {t('orchestrationBoard.boardDispatch.dialog.cancel', 'Cancel')}
          </Button>
          <Button disabled={sending || !body.trim() || !subject.trim()} onClick={() => void send()}>
            {sending
              ? t('orchestrationBoard.boardDispatch.dialog.sending', 'Sending…')
              : t('orchestrationBoard.boardDispatch.dialog.send', 'Send again')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
