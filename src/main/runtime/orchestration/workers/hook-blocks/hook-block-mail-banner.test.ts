import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '#shared/agent-session/journal/agent-session-journal-types'
import type { BoardDispatchBlockedEvent } from '#shared/session-relations/board-dispatch'
import { testOrcaSessionId } from '#shared/agent-session/identity/orca-session-address-test-fixture'
import { formatOrcaSessionAddress } from '#shared/agent-session/identity/orca-session-address'
import { BoardDispatchLedger } from '../../../../session-relations/board-dispatch-ledger'
import { BoardDispatchReconciler } from '../../../../session-relations/board-dispatch-reconciler'
import { BoardHookBlockStore } from '../../../../session-relations/board-hook-block-store'
import { ReviewChecklistDb } from '../../../../session-relations/review-checklist-db'
import { resendBoardDispatch } from '../../../../session-relations/review-checklist-send'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import { createHookBlockEscalation } from './hook-block-escalation'
import { HOOK_BLOCKED_PAYLOAD_KIND } from './hook-block-notice'

const HOME_CHAT = testOrcaSessionId('3c1f7a2e-9b4d-4e6a-8f20-6d5b1c9e7a41')
const HOME_ADDRESS = formatOrcaSessionAddress(HOME_CHAT)

let dir: string
let db: OrchestrationDb
let clock: number
let sequence: number
let events: BoardDispatchBlockedEvent[]
let notified: string[]
let store: BoardHookBlockStore
let dispatches: BoardDispatchReconciler
let run: ReturnType<typeof createHookBlockEscalation>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hook-block-mail-'))
  db = new OrchestrationDb(':memory:')
  clock = 1_000_000
  sequence = 10
  events = []
  notified = []
  store = new BoardHookBlockStore(dir)
  dispatches = new BoardDispatchReconciler({
    ledger: new BoardDispatchLedger(dir),
    store,
    makeRootOf: () => (id) => id,
    botIdOf: () => 'b1',
    botNameOf: () => 'Bot',
    sendMail: (mail) => {
      const sent = db.messages.insertMessage({
        ...mail,
        type: 'worker_done',
        priority: mail.priority === 'high' ? 'high' : 'normal'
      })
      notified.push(sent.to_handle)
      return sent.id
    },
    onBlocked: (event) => events.push(event),
    now: () => clock
  })
  run = createHookBlockEscalation({
    store,
    getDb: () => db,
    notify: (handle) => notified.push(handle),
    sessionName: () => 'home',
    botTarget: async () => 'is-owner-chat',
    dispatches,
    now: () => clock
  })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const workerDone = () =>
  db.messages.insertMessage({
    from: 'term_worker',
    to: HOME_ADDRESS,
    subject: 'Done',
    body: `Report at ${homedir()}/x/report.md`,
    type: 'worker_done',
    priority: 'high',
    payload: JSON.stringify({ reportPath: `${homedir()}/x/report.md` })
  })

const hookNotice = () =>
  db.messages.insertMessage({
    from: 'term_other',
    to: HOME_ADDRESS,
    subject: 'Input blocked by hook',
    body: 'an input never arrived',
    type: 'escalation',
    payload: JSON.stringify({ kind: HOOK_BLOCKED_PAYLOAD_KIND })
  })

function blockedMail(messageIds: string[], noticeCopy = false) {
  sequence += 10
  const prompt: AgentJournalRenderItem = {
    itemId: `prompt-${sequence}`,
    revision: 1,
    sequence,
    observedAt: clock,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'mail' }],
      from: {
        kind: 'agent',
        senders: [],
        orchestration: {
          message: 'mail-notice',
          mailbox: HOME_ADDRESS,
          dispatchId: null,
          messages: messageIds.map((messageId) => ({
            messageId,
            runId: 'run_1',
            from: 'term_worker'
          }))
        }
      }
    }
  }
  const item: AgentJournalRenderItem = {
    itemId: `blocked-${sequence}`,
    revision: 1,
    sequence: sequence + 1,
    observedAt: clock,
    turnScope: { kind: 'thread' },
    body: {
      kind: 'status',
      text: 'Blocked by hook',
      hookBlock: {
        reason: 'sensitive path',
        ...(noticeCopy ? { noticeCopy: true } : {})
      }
    }
  }
  return {
    sessionId: HOME_CHAT,
    item,
    readLatestPrompt: async () => prompt,
    readUndeliveredPrompt: async () => null
  }
}

it('records a blocked mail in the owner chat as a banner, and sends it again as the original', async () => {
  const done = workerDone()
  await run(blockedMail([done.id]))
  expect(events).toMatchObject([
    {
      targetName: 'Bot',
      subject: 'Done',
      reason: 'sensitive path',
      from: 'term_worker',
      messageId: done.id
    }
  ])
  expect(store.active()).toMatchObject([{ inputKind: 'mail', suppressed: 'board-banner' }])
  const [record] = dispatches.list()
  expect(record).toMatchObject({
    status: 'blocked',
    text: 'Report at ~/x/report.md',
    mail: {
      messageId: done.id,
      from: 'term_worker',
      to: HOME_ADDRESS,
      type: 'worker_done'
    }
  })
  // The stored message keeps the real path.
  expect(db.inbox.getMessageById(done.id)?.body).toContain(homedir())

  const reviews = ReviewChecklistDb.open(':memory:')
  const outcome = await resendBoardDispatch(null, reviews, dispatches, {
    id: record.id,
    subject: 'Done',
    text: 'Edited body'
  })
  reviews.close()
  expect(outcome).toMatchObject({ ok: true, sent: 1 })
  const resent = db.inbox.getMessageById(dispatches.get(record.id)?.resentAs ?? '')
  expect(resent).toMatchObject({
    from_handle: 'term_worker',
    to_handle: HOME_ADDRESS,
    type: 'worker_done',
    body: 'Edited body',
    priority: 'high',
    payload: JSON.stringify({ reportPath: '~/x/report.md' })
  })
  expect(notified).toContain(HOME_ADDRESS)
  expect(dispatches.get(record.id)?.status).toBe('resent')
})

it('handles the real message of a batch that also holds a hook notice', async () => {
  const notice = hookNotice()
  const done = workerDone()
  await run(blockedMail([notice.id, done.id], true))
  expect(events).toMatchObject([{ messageId: done.id }])
  expect(events).toHaveLength(1)
  expect(store.active()[0]?.suppressed).toBe('board-banner')
})

it('keeps notice-blocked when every message is a notice, and when the ids are unknown', async () => {
  await run(blockedMail([hookNotice().id]))
  expect(store.active()[0]).toMatchObject({ suppressed: 'notice-blocked' })
  expect(events).toEqual([])
  clock += 10 * 60_000
  await run(blockedMail(['msg_missing'], true))
  expect(store.active().at(-1)).toMatchObject({ suppressed: 'notice-blocked' })
  expect(dispatches.list()).toEqual([])
})

it('dismisses a blocked mail record', async () => {
  const done = workerDone()
  await run(blockedMail([done.id]))
  const [record] = dispatches.list()
  expect(await dispatches.dismiss(record.id)).toBe(true)
  expect(dispatches.get(record.id)?.status).toBe('dismissed')
  expect(store.active()).toEqual([])
})
