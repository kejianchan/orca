// Security boundary of a plugin's `orchestration.accept`: it records only a dispatch waiting on review, removes only
// its own record, and never removes one the person records while it runs.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { getDispatchAcceptance } from '../runtime/orchestration/db/dispatch-acceptance/dispatch-acceptance-store'
import {
  acceptPluginSessionRelationDispatch,
  acceptSessionRelationDispatch
} from './session-relation-accept'
import { SessionRelationStore } from './session-relation-store'

const PLUGIN = 'plugin:local.task-manager'

let dir: string
let sql: InstanceType<typeof SyncDatabase>
let store: SessionRelationStore

const db = (): { db: typeof sql } => ({ db: sql })

async function add(id: string, awaiting: 'review' | 'reply'): Promise<void> {
  sql
    .prepare('INSERT INTO tasks(id, result) VALUES (?, ?)')
    .run(`task_${id}`, JSON.stringify({ awaiting }))
  sql
    .prepare('INSERT INTO dispatch_contexts(id, task_id, status) VALUES (?, ?, ?)')
    .run(id, `task_${id}`, 'completed')
  await store.record({
    dispatchId: id,
    parent: { agent: 'claude', sessionId: 'parent' },
    child: { agent: 'claude', sessionId: `child-${id}` },
    recordedAt: 1
  })
}

const plugin = (dispatchId: string, accepted: boolean) =>
  acceptPluginSessionRelationDispatch(db(), store, {
    dispatchId,
    accepted,
    pluginKey: 'local.task-manager'
  })

const board = (dispatchId: string, accepted: boolean) =>
  acceptSessionRelationDispatch(db(), store, {
    dispatchId,
    accepted,
    by: 'board',
    source: 'board'
  })

const recordedBy = async (id: string): Promise<(string | undefined)[]> => [
  getDispatchAcceptance(db(), id)?.by,
  (await store.list()).find((entry) => entry.dispatchId === id)?.acceptance?.by
]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'plugin-accept-'))
  sql = new SyncDatabase(join(dir, 'orchestration.db'))
  sql.exec(`
    CREATE TABLE tasks(id TEXT PRIMARY KEY, task_title TEXT, result TEXT);
    CREATE TABLE dispatch_contexts(id TEXT PRIMARY KEY, run_id TEXT, task_id TEXT, status TEXT, last_failure TEXT,
      completed_at TEXT, assignee_orca_session_id TEXT, creator_orca_session_id TEXT, creator_pane_key TEXT,
      follow_up_of_dispatch_id TEXT);
  `)
  store = new SessionRelationStore(dir)
})

afterEach(async () => {
  sql.close()
  await rm(dir, { recursive: true, force: true })
})

describe('acceptPluginSessionRelationDispatch', () => {
  it('records as the plugin, and never answers a reply', async () => {
    await add('ctx_review', 'review')
    await add('ctx_reply', 'reply')

    expect(await plugin('ctx_review', true)).toEqual({ ok: true, changed: true, own: true })
    expect(await recordedBy('ctx_review')).toEqual([PLUGIN, PLUGIN])
    expect(await plugin('ctx_reply', true)).toEqual({ ok: false, reason: 'awaits_reply' })
    expect(await recordedBy('ctx_reply')).toEqual([undefined, undefined])
  })

  it("keeps and refuses to remove another's record", async () => {
    await add('ctx_board', 'review')
    await board('ctx_board', true)

    expect(await plugin('ctx_board', true)).toEqual({ ok: true, changed: false, own: false })
    expect(await plugin('ctx_board', false)).toEqual({ ok: false, reason: 'not_own' })
    expect(await recordedBy('ctx_board')).toEqual(['board', 'board'])
  })

  it('leaves the record the person makes while the plugin removes its own', async () => {
    for (let i = 0; i < 8; i += 1) {
      const id = `ctx_race_${i}`
      await add(id, 'review')
      await plugin(id, true)
      const owner = async (): Promise<void> => {
        await board(id, false)
        await board(id, true)
      }
      const undo = async (): Promise<void> => {
        for (let step = 0; step < i; step += 1) {
          await Promise.resolve()
        }
        await plugin(id, false)
      }

      await Promise.all([owner(), undo()])

      expect(await recordedBy(id)).toEqual(['board', 'board'])
    }
  })
})
