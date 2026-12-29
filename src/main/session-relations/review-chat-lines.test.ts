import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import { dispatchReviewNoteOf } from '../../shared/session-relations/dispatch-review-note'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { recordDeferredFollowUpReview, deferFollowUpReview } from './deferred-follow-up-review'
import { settleFollowUpReview } from './follow-up-review'
import { archiveSettledDispatchOutcomes } from './session-relation-dispatch-state'
import { listPendingReviews } from './pending-reviews'
import { withReviewFacts } from './relation-review-facts'
import { helperDecisionsNote } from '../runtime/orchestration/mailbox/formatting/helper-decisions-note'
import { noteHelperDecisions, noteReviewChange } from './review-chat-lines'
import { SessionRelationStore } from './session-relation-store'

const written = vi.hoisted((): { messageId: string; body: AgentJournalItemBody }[] => [])
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({ deps: { store: { listConversations: () => [] } } }),
  onStructuredAgentSessionHostChanged: () => () => {}
}))
vi.mock('../runtime/orca-chat-card', () => ({
  appendOrcaChatCard: async (_chat: string, card: (typeof written)[number]) => {
    written.push(card)
    return true
  }
}))

const MAIN = '00000000-0000-4000-8000-000000000001'
let dir: string
let db: OrchestrationDb
let store: SessionRelationStore

async function finished(
  awaiting: 'review' | 'reply',
  creatorDispatchId: string | null = null,
  body = 'body',
  round: { title?: string; subject?: string; follows?: string } = {}
): Promise<string> {
  const { title = 'Export', subject, follows = null } = round
  const task = db.tasks.createTask({ runId: 'run_legacy_local', spec: 'export', taskTitle: title })
  const id = db.dispatches.createDispatchContext({
    taskId: task.id,
    assigneeHandle: `term_${task.id}`,
    creator: { kind: 'system' },
    maxDepth: 3
  }).id
  db.db
    .prepare("UPDATE tasks SET result = ?, status = 'completed' WHERE id = ?")
    .run(JSON.stringify({ awaiting, body, subject }), task.id)
  db.db
    .prepare(
      `UPDATE dispatch_contexts SET status = 'completed', completed_at = '2026-12-20 08:00:00',
       creator_orca_session_id = ?, creator_dispatch_id = ?, follow_up_of_dispatch_id = ? WHERE id = ?`
    )
    .run(MAIN, creatorDispatchId, follows, id)
  await store.record({
    dispatchId: id,
    parent: { agent: 'claude', sessionId: 'main' },
    child: { agent: 'claude', sessionId: `child-${id}` },
    recordedAt: 1,
    parentOrcaSessionId: MAIN
  })
  return id
}

const waiting = async (): Promise<string[]> =>
  (await listPendingReviews(db, store, { chatSessionId: MAIN, home: false, since: 0 })).own.map(
    (item) => item.dispatchId
  )

beforeEach(async () => {
  written.length = 0
  dir = await mkdtemp(join(tmpdir(), 'review-chat-lines-'))
  db = new OrchestrationDb(join(dir, 'orchestration.db'))
  store = new SessionRelationStore(dir)
})

afterEach(async () => {
  db.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

it('writes one row for requested changes, however often it is settled', async () => {
  const id = await finished('review')
  const plan = { dispatchId: id, awaiting: 'review', decision: 'changes' } as const
  const followUp = { followUpDispatchId: 'ctx_next', followUpTitle: 'Round two', by: 'bot:Chen' }

  await settleFollowUpReview(db, store, plan, followUp, 1)
  await settleFollowUpReview(db, store, plan, followUp, 2)

  expect(new Set(written.map((line) => line.messageId))).toEqual(
    new Set([`dispatch-review:changes:${id}`])
  )
  expect(dispatchReviewNoteOf(written[0]!.body)).toMatchObject({ kind: 'changes', title: 'Export' })
})

it('carries what a helper asks on the row, on one line and capped', async () => {
  const parent = await finished('review')
  await finished('reply', parent, `CSV or\nExcel ${'x'.repeat(300)}`)

  await noteHelperDecisions(db, parent)

  const note = dispatchReviewNoteOf(written[0]!.body)
  expect(note?.kind).toBe('needs_you')
  expect(note?.detail?.startsWith('CSV or Excel x')).toBe(true)
  expect(note?.detail).toHaveLength(200)
})

it('keeps a delivery waiting until its unconfirmed follow-up is seen to start', async () => {
  const id = await finished('review')
  await store.setFollowUps([{ dispatchId: id, followUpDispatchId: 'ctx_next' }])
  deferFollowUpReview(
    db,
    { dispatchId: id, awaiting: 'review', decision: 'accepted' },
    { followUpDispatchId: 'ctx_next', followUpTitle: 'Round two', by: 'bot:Chen' }
  )
  expect(await waiting()).toEqual([id])
  expect(written).toEqual([])

  await recordDeferredFollowUpReview(db, store, 'ctx_next')

  expect(await waiting()).toEqual([])
  expect((await store.list())[0]?.acceptance).toMatchObject({ kind: 'accepted', by: 'bot:Chen' })
})

it("names an accepted delivery by its report's subject, else the title before an automatic follow-up", async () => {
  const followUpOf = async (subject?: string): Promise<string> => {
    const first = await finished('review', null, 'body', { title: 'Owner additions' })
    return finished('review', null, 'body', { title: 'New messages', follows: first, subject })
  }
  const reported = await followUpOf('Query without login')
  const silent = await followUpOf()

  for (const dispatchId of [reported, silent]) {
    await noteReviewChange(db, store, {
      dispatchId,
      acceptance: { kind: 'accepted', awaiting: 'review', at: 1, by: 'board', source: 'board' }
    })
  }

  expect(written.map((line) => dispatchReviewNoteOf(line.body)?.title)).toEqual([
    'Query without login',
    'Owner additions'
  ])
})

it('titles requested changes by the card rule, also once the earlier round is cleaned', async () => {
  const first = await finished('review', null, 'body', { title: 'Owner additions' })
  const second = await finished('review', null, 'body', { title: 'New messages', follows: first })
  await archiveSettledDispatchOutcomes(db, store)
  db.db.prepare('DELETE FROM dispatch_contexts WHERE id = ?').run(first)

  await settleFollowUpReview(
    db,
    store,
    { dispatchId: second, awaiting: 'review', decision: 'changes' },
    { followUpDispatchId: 'ctx_next', followUpTitle: 'Round two', by: 'bot:Chen' }
  )

  expect(written.map((line) => dispatchReviewNoteOf(line.body)?.title)).toEqual(['Owner additions'])
})

it("shows a helper's decision under its report's subject, in chats and on the board", async () => {
  const parent = await finished('review')
  const auto = { title: 'New messages', subject: 'Which export format' }
  await finished('reply', parent, 'CSV or JSON', auto)

  await noteHelperDecisions(db, parent)
  const note = helperDecisionsNote(
    { type: 'worker_done', payload: JSON.stringify({ dispatchId: parent }) },
    db
  )
  const board = withReviewFacts(db, await store.list()).find((e) => e.dispatchId === parent)

  expect(written.map((line) => dispatchReviewNoteOf(line.body)?.title)).toEqual([
    'Which export format'
  ])
  expect(note).toContain('- Which export format: CSV or JSON')
  expect(board?.helperDecisions?.map((item) => item.title)).toEqual(['Which export format'])
})
