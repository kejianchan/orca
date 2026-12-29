// A real orchestration database with chains of dispatches the main chat sent, and their relation records.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { listPendingReviews } from './pending-reviews'
import { SessionRelationStore } from './session-relation-store'

export const MAIN = '00000000-0000-4000-8000-000000000001'

export type Link = {
  follows?: string
  status?: 'completed' | 'failed' | 'dispatched'
  awaiting?: 'review' | 'reply'
  creator?: string
  /** False: a follow-up that never got a relation record of its own. */
  recorded?: boolean
  title?: string
  subject?: string
}

export const followUp = (followUpDispatchId: string) => ({
  followUpDispatchId,
  followUpTitle: 'Round two',
  by: 'bot:Chen'
})

export async function createFollowUpWorld() {
  const dir = await mkdtemp(join(tmpdir(), 'follow-up-chain-'))
  const db = new OrchestrationDb(join(dir, 'orchestration.db'))
  const store = new SessionRelationStore(dir)

  async function dispatched(link: Link = {}): Promise<string> {
    const { follows = null, status = 'completed', awaiting, creator = null } = link
    const { title = 'Export', subject } = link
    const task = db.tasks.createTask({
      runId: 'run_legacy_local',
      spec: 'export',
      taskTitle: title
    })
    const id = db.dispatches.createDispatchContext({
      taskId: task.id,
      assigneeHandle: `term_${task.id}`,
      creator: { kind: 'system' },
      maxDepth: 3
    }).id
    db.db
      .prepare('UPDATE tasks SET result = ? WHERE id = ?')
      .run(JSON.stringify({ ...(awaiting ? { awaiting } : {}), subject }), task.id)
    db.db
      .prepare(
        `UPDATE dispatch_contexts SET status = ?, completed_at = '2026-12-20 08:00:00',
         creator_orca_session_id = ?, creator_dispatch_id = ?, follow_up_of_dispatch_id = ?
         WHERE id = ?`
      )
      .run(status, MAIN, creator, follows, id)
    if (link.recorded !== false) {
      await store.record({
        dispatchId: id,
        parent: { agent: 'claude', sessionId: 'main' },
        child: { agent: 'claude', sessionId: `child-${id}` },
        recordedAt: 1,
        parentOrcaSessionId: MAIN
      })
    }
    return id
  }

  /** A follow-up still starting: nobody has seen it run yet. */
  function unseen(dispatchId: string): void {
    db.db
      .prepare("INSERT INTO worker_dispatches (dispatch_id, state) VALUES (?, 'start_unknown')")
      .run(dispatchId)
  }

  const waiting = async (): Promise<string[]> =>
    (await listPendingReviews(db, store, { chatSessionId: MAIN, home: false, since: 0 })).own.map(
      (item) => item.dispatchId
    )

  const dispose = async (): Promise<void> => {
    db.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }

  return { dir, db, store, dispatched, unseen, waiting, dispose }
}

export type FollowUpWorld = Awaited<ReturnType<typeof createFollowUpWorld>>
