import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { translate } from '@/i18n/i18n'
import { sendMessageToAgent } from '@/lib/agent-session/messaging/agent-message-send'
import { activeAgentNotesSendFailureMessage } from '@/lib/agent-session/messaging/terminal/active-agent-note-send-result'
import type { BoardNode } from './orchestration-board-model'
import {
  boardReplyMessage,
  resolveBoardReplyTarget,
  type BoardReplyKind,
  type BoardReplyTarget
} from './orchestration-board-reply'

export type OrchestrationBoardReply = {
  /** The main session's open tab the reply goes to; null when it is not open here. */
  target: BoardReplyTarget | null
  sending: boolean
  /** Writes the reply into the main session; true once it took it. */
  send: (kind: BoardReplyKind, body: string) => Promise<boolean>
}

/** Sends a board reply or approval for one node to the main session that dispatched it. */
export function useOrchestrationBoardReply(
  node: BoardNode,
  parent: BoardNode | null
): OrchestrationBoardReply {
  // The selector answers with a string so tab changes elsewhere do not re-render the drawer.
  const targetKey = useAppStore((state) => {
    const found = resolveBoardReplyTarget(node, parent, state)
    return found ? JSON.stringify(found) : null
  })
  const target = useMemo(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the key is a BoardReplyTarget serialized just above.
    () => (targetKey ? (JSON.parse(targetKey) as BoardReplyTarget) : null),
    [targetKey]
  )
  const [sending, setSending] = useState(false)
  const send = useCallback(
    async (kind: BoardReplyKind, body: string): Promise<boolean> => {
      if (!target) {
        return false
      }
      return sendBoardReply(target, node, kind, body, setSending)
    },
    [node, target]
  )
  return { target, sending, send }
}

/** Writes the reply into the main session and reports whether it took; the sending flag clears either way. */
async function sendBoardReply(
  target: BoardReplyTarget,
  node: BoardNode,
  kind: BoardReplyKind,
  body: string,
  setSending: (sending: boolean) => void
): Promise<boolean> {
  setSending(true)
  try {
    const result = await sendMessageToAgent({
      worktreeId: target.worktreeId,
      target: target.messageTarget,
      prompt: boardReplyMessage(node, kind, body, translate)
    })
    if (result.status === 'sent' || result.status === 'unconfirmed') {
      toast.success(
        result.status === 'sent'
          ? translate('orchestrationBoard.reply.toast.sent', 'Sent to the main session')
          : translate(
              'orchestrationBoard.reply.toast.unconfirmed',
              'Sent, but the main session has not confirmed it yet'
            )
      )
      return true
    }
    toast.error(
      activeAgentNotesSendFailureMessage(result.status, {
        explicitTarget: true,
        ...(result.code ? { code: result.code } : {})
      })
    )
    return false
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return false
  } finally {
    setSending(false)
  }
}
