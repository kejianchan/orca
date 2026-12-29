import type { HookBlockedInput } from '../../../../native-chat/agent-session-wire/journal-ingress/hook-blocked-input-observer'
import type { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import type { SessionHookBlock } from '../../../../../shared/session-relations/session-hook-block'
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../addressing/session-lineage/canonical-orca-session-id'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { shortHash } from '../../db/messages/short-hash'
import { stringifyRedactedPayload } from '../../terminal-authority/views/worker-terminal-redaction'
import { chatWorkerDispatches } from '../turn-stops/chat-worker-error-escalation'
import { dispatchReportMailbox } from '../reports/dispatch-report-mailbox'
import { escalateWorkerFailure } from '../reports/worker-failure-escalation'
import type { BoardDispatchReconciler } from '../../../../session-relations/board-dispatch-reconciler'
import { remindBlockedSession } from './hook-block-self-reminder'
import { classifyBlockedInput, readBlockedPromptText } from './hook-block-input'
import {
  describeHookBlockNotice,
  HOOK_BLOCKED_PAYLOAD_KIND,
  HOOK_BLOCK_NOTICE_REASON_LIMIT,
  isHookBlockedNoticePayload
} from './hook-block-notice'

/** Where a session with no dispatcher reports: its bot's owner chat, or nowhere (it is that chat). */
export type HookBlockBotTarget = { to: string } | 'is-owner-chat' | null

export type HookBlockEscalationDeps = {
  store: BoardHookBlockStore
  getDb: () => OrchestrationDb | null
  notify: (handle: string, messageType: string) => void
  sessionName: (sessionId: string) => string | null
  botTarget: (sessionId: string) => Promise<HookBlockBotTarget>
  /** The board's review dispatches; a block one of them caused is the board's to report, not a notice. */
  dispatches?: Pick<BoardDispatchReconciler, 'matchBlock'> &
    Partial<Pick<BoardDispatchReconciler, 'recordBlockedMail'>>
  now?: () => number
}

type Outcome = Pick<SessionHookBlock, 'notified' | 'suppressed'> & {
  dispatchId?: string
}

/** Tells a blocked session's dispatcher (or its bot's owner) that an input never arrived, and records it for the board. */
export function createHookBlockEscalation(
  deps: HookBlockEscalationDeps
): (input: HookBlockedInput) => Promise<void> {
  const now = deps.now ?? Date.now
  // One at a time, so two blocks of one session cannot both miss the other's record.
  let chain: Promise<void> = Promise.resolve()

  /** The blocked mail's messages the database knows, split into this feature's own notices and the real ones. */
  const readBlockedMail = (db: OrchestrationDb, messageIds: readonly string[] | undefined) => {
    const rows = (messageIds ?? []).flatMap((id) => {
      const row = db.inbox.getMessageById(id)
      return row ? [row] : []
    })
    return {
      known: rows.length > 0,
      real: rows.filter((row) => !isHookBlockedNoticePayload(row.payload))
    }
  }

  const tell = async (
    input: HookBlockedInput,
    facts: Parameters<typeof describeHookBlockNotice>[0],
    noticeCopy: boolean
  ): Promise<Outcome> => {
    const db = deps.getDb()
    const { sessionId, inputKind, source } = facts
    if (!db) {
      return { notified: null, suppressed: 'no-dispatcher' }
    }
    // The database tells a notice from a real message; the notice's own wording is only the guess for ids it lacks.
    const mail = inputKind === 'mail' ? readBlockedMail(db, source?.messageIds) : null
    if (mail?.known ? mail.real.length === 0 : noticeCopy) {
      return { notified: null, suppressed: 'notice-blocked' }
    }
    const messageId = `msg_hookblock_${shortHash([sessionId, input.item.itemId])}`
    const payload = {
      kind: HOOK_BLOCKED_PAYLOAD_KIND,
      sessionId,
      inputKind,
      ...(source ? { source } : {}),
      reason: facts.reason
    }
    const [owner] = chatWorkerDispatches(sessionId, db)
    const { subject, body } = describeHookBlockNotice(facts)
    if (owner) {
      const sent = escalateWorkerFailure(
        db,
        owner.dispatch,
        {
          from: owner.from,
          id: messageId,
          mailbox: () => dispatchReportMailbox(db, owner.dispatch),
          describe: () => ({ subject, body }),
          payload
        },
        deps.notify
      )
      return sent
        ? {
            notified: { to: sent.to_handle, messageId: sent.id },
            suppressed: null,
            dispatchId: owner.dispatch.id
          }
        : {
            notified: null,
            suppressed: 'no-dispatcher',
            dispatchId: owner.dispatch.id
          }
    }
    const target = await deps.botTarget(sessionId)
    if (target === 'is-owner-chat' && mail?.real.length && deps.dispatches?.recordBlockedMail) {
      const recorded = await deps.dispatches.recordBlockedMail({
        sessionId,
        at: now(),
        reason: facts.reason,
        messages: mail.real.map((row) => ({
          id: row.id,
          from: row.from_handle,
          to: row.to_handle,
          type: row.type,
          priority: row.priority,
          payload: row.payload,
          threadId: row.thread_id,
          subject: row.subject,
          body: row.body
        }))
      })
      return {
        notified: null,
        suppressed: recorded ? 'board-banner' : 'no-dispatcher'
      }
    }
    if (!target || target === 'is-owner-chat') {
      return { notified: null, suppressed: 'no-dispatcher' }
    }
    const from = isOrcaSessionId(sessionId)
      ? formatOrcaSessionAddress(canonicalOrcaSessionId(sessionId))
      : sessionId
    const sent = db.messages.insertMessage({
      id: messageId,
      from,
      to: target.to,
      subject,
      body,
      type: 'escalation',
      priority: 'high',
      payload: stringifyRedactedPayload(payload)
    })
    deps.notify(sent.to_handle, sent.type)
    return {
      notified: { to: sent.to_handle, messageId: sent.id },
      suppressed: null
    }
  }

  /** Best effort: the record and the dispatcher's notice stand whether or not the session could be reminded. */
  const remind = (sessionId: string, itemId: string, taskId: string | undefined) => {
    const db = deps.getDb()
    if (!db) {
      return null
    }
    try {
      return remindBlockedSession(db, { sessionId, taskId, itemId }, deps.notify)
    } catch (error) {
      console.warn('[hook-block] could not remind a blocked session', error)
      return null
    }
  }

  const process = async (input: HookBlockedInput): Promise<void> => {
    await deps.store.ready
    const { sessionId, item } = input
    const mark = item.body.kind === 'status' ? item.body.hookBlock : undefined
    if (!mark || !deps.store.claim(sessionId, item.itemId)) {
      return
    }
    const blocked = await classifyBlockedInput(mark, item, input)
    const reason = mark.reason.slice(0, HOOK_BLOCK_NOTICE_REASON_LIMIT)
    const at = now()
    if (deps.dispatches && (blocked.kind === 'person' || blocked.kind === 'unknown')) {
      const promptText = await readBlockedPromptText(item, input)
      if (await deps.dispatches.matchBlock({ sessionId, at, reason, promptText })) {
        return
      }
    }
    if (blocked.kind === 'person') {
      return
    }
    if (
      deps.store.merge(sessionId, reason, at, {
        inputKind: blocked.kind,
        source: blocked.source
      })
    ) {
      return
    }
    const { dispatchId, ...result } = await tell(
      input,
      {
        sessionName: deps.sessionName(sessionId),
        sessionId,
        inputKind: blocked.kind,
        source: blocked.source,
        reason
      },
      blocked.noticeCopy === true
    )
    const reminded =
      blocked.kind === 'task-notification' && blocked.noticeCopy !== true
        ? remind(sessionId, item.itemId, blocked.source?.taskId)
        : null
    deps.store.add(sessionId, {
      count: 1,
      firstAt: at,
      latestAt: at,
      inputKind: blocked.kind,
      ...(blocked.source ? { source: blocked.source } : {}),
      reason,
      ...result,
      ...(dispatchId ? { dispatchId } : {}),
      ...(reminded ? { reminded } : {})
    })
  }

  return (input) => {
    chain = chain
      .then(() => process(input))
      .catch((error: unknown) => {
        console.warn('[hook-block] could not escalate a blocked input', error)
      })
    return chain
  }
}
