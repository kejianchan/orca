import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { BoardNode } from './orchestration-board-model'
import { boardNodeTakesReply, type BoardReplyKind } from './orchestration-board-reply'
import { useOrchestrationBoardReply } from './use-orchestration-board-reply'

/**
 * Reply to, or approve, a worker that waits on its main session, from the drawer. The text goes to that main session
 * as a message naming the worker and its question; the main session answers the worker itself. A terminal main
 * session takes it as typed input, so sending there asks once more first.
 */
export function OrchestrationBoardReplyPanel({
  node,
  parent,
  onOpenSession
}: {
  node: BoardNode
  parent: BoardNode | null
  onOpenSession: (session: AiVaultSession) => void
}): React.JSX.Element | null {
  if (!boardNodeTakesReply(node)) {
    return null
  }
  // Keyed by dispatch so a draft never carries over to another worker.
  return (
    <ReplyPanelBody
      key={node.dispatchId ?? node.id}
      node={node}
      parent={parent}
      onOpenSession={onOpenSession}
    />
  )
}

function ReplyPanelBody({
  node,
  parent,
  onOpenSession
}: {
  node: BoardNode
  parent: BoardNode | null
  onOpenSession: (session: AiVaultSession) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { target, sending, send } = useOrchestrationBoardReply(node, parent)
  const [body, setBody] = useState('')
  // A terminal main session takes the text as typed input: the first click only arms the send.
  const [armed, setArmed] = useState<BoardReplyKind | null>(null)
  const review = node.status === 'review'

  const submit = async (kind: BoardReplyKind): Promise<void> => {
    if (target?.kind === 'terminal' && armed !== kind) {
      setArmed(kind)
      return
    }
    setArmed(null)
    if (await send(kind, kind === 'reply' ? body : '')) {
      setBody('')
    }
  }

  return (
    <section className="mt-4">
      <h3 className="mb-1.5 text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {review
          ? t('orchestrationBoard.reply.headingReview', 'Review or reply')
          : t('orchestrationBoard.reply.heading', 'Reply')}
      </h3>
      {target ? (
        <>
          <Textarea
            value={body}
            onChange={(event) => {
              setBody(event.target.value)
              setArmed(null)
            }}
            rows={3}
            placeholder={t(
              'orchestrationBoard.reply.placeholder',
              'Your reply goes to the main session, which passes it to this worker…'
            )}
            aria-label={t('orchestrationBoard.reply.label', 'Reply to the main session')}
          />
          {armed ? (
            <p role="alert" className="mt-1.5 text-2xs text-status-warning-text">
              {t(
                'orchestrationBoard.reply.terminalConfirm',
                'The main session runs in a terminal: this is typed straight into it and may interrupt what it is doing. Click again to send.'
              )}
            </p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {review ? (
              <Button
                type="button"
                size="xs"
                disabled={sending}
                onClick={() => void submit('approve')}
              >
                {armed === 'approve'
                  ? t('orchestrationBoard.reply.confirmApprove', 'Confirm approve')
                  : t('orchestrationBoard.reply.approve', 'Approve')}
              </Button>
            ) : null}
            <Button
              type="button"
              size="xs"
              variant={review ? 'outline' : 'default'}
              disabled={sending || !body.trim()}
              onClick={() => void submit('reply')}
            >
              {armed === 'reply'
                ? t('orchestrationBoard.reply.confirmSend', 'Confirm send')
                : t('orchestrationBoard.reply.send', 'Send reply')}
            </Button>
            {armed ? (
              <Button type="button" size="xs" variant="ghost" onClick={() => setArmed(null)}>
                {t('orchestrationBoard.reply.cancel', 'Cancel')}
              </Button>
            ) : null}
          </div>
          <p className="mt-1.5 text-2xs text-muted-foreground">
            {target.kind === 'terminal'
              ? t(
                  'orchestrationBoard.reply.noteTerminal',
                  'Sent to the main session’s terminal. Approving does not mark the worker completed here.'
                )
              : t(
                  'orchestrationBoard.reply.noteChat',
                  'Sent to the main session’s chat. Approving does not mark the worker completed here.'
                )}
          </p>
        </>
      ) : (
        <div className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
          <p>
            {t(
              'orchestrationBoard.reply.notOpen',
              'The main session is not open in a tab, so the board cannot send to it. Open it, then reply here.'
            )}
          </p>
          {parent?.session ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="mt-1.5"
              onClick={() => parent.session && onOpenSession(parent.session)}
            >
              {t('orchestrationBoard.reply.openMain', 'Open main session')}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  )
}
