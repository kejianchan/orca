import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { REVIEW_CHECKLISTS_DB_FILE, ReviewChecklistDb } from './review-checklist-db'
import { REVIEW_CHECKLISTS_SCHEMA_V1 } from './review-checklist-db-rows'
import { REVIEW_CHECKLIST_STATE_FILE } from './review-checklist-store'

const BOT = { kind: 'bot', botId: 'b1', botName: 'Starting Bot', chat: 'new' } as const

describe('moving the older board JSON into the database', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'review-checklist-db-'))
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, REVIEW_CHECKLIST_STATE_FILE),
      JSON.stringify({
        version: 1,
        workspaces: {
          'worktree:repo::/w/a': {
            'R-0001': {
              fingerprint: 'f1',
              dispatches: [{ at: 5, target: BOT, sessionId: 's1', checklist: '~/c.md' }],
              wontfix: null
            },
            'fp:abc': { fingerprint: 'abc', dispatches: [], wontfix: { at: 9 } }
          }
        }
      })
    )
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('moves records in once, renames the file, and files fp: records under the id they gain', async () => {
    const path = join(dir, REVIEW_CHECKLISTS_DB_FILE)
    const first = ReviewChecklistDb.open(path, dir)
    const dispatch = { at: 5, target: BOT, sessionId: 's1', checklist: '~/c.md' }
    expect(first.boardState()).toEqual({
      'repo::/w/a': {
        'R-0001': { fingerprint: 'f1', dispatches: [dispatch], wontfix: null },
        'fp:abc': { fingerprint: 'abc', dispatches: [], wontfix: { at: 9 } }
      }
    })
    expect(existsSync(join(dir, REVIEW_CHECKLIST_STATE_FILE))).toBe(false)
    expect(existsSync(join(dir, `${REVIEW_CHECKLIST_STATE_FILE}.migrated`))).toBe(true)
    first.close()

    // A file that shows up later is not read again.
    await writeFile(
      join(dir, REVIEW_CHECKLIST_STATE_FILE),
      JSON.stringify({
        version: 1,
        workspaces: {
          'repo::/w/a': {
            'R-0001': { fingerprint: 'f1', dispatches: [dispatch, dispatch], wontfix: null }
          }
        }
      })
    )
    const second = ReviewChecklistDb.open(path, dir)
    expect(second.boardState()['repo::/w/a']['R-0001'].dispatches).toHaveLength(1)
    expect(existsSync(join(dir, REVIEW_CHECKLIST_STATE_FILE))).toBe(true)

    second.recordDispatch('repo::/w/a', [{ key: 'R-0002', fingerprint: 'abc' }], {
      at: 20,
      target: BOT,
      sessionId: null,
      checklist: 'rc_1'
    })
    const adopted = second.boardState()['repo::/w/a']
    expect(Object.keys(adopted).sort()).toEqual(['R-0001', 'R-0002'])
    expect(adopted['R-0002']).toMatchObject({ wontfix: { at: 9 } })
    expect(adopted['R-0002'].dispatches).toHaveLength(1)
    second.close()
  })
})

describe('upgrading a version-1 database', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'review-checklist-db-v1-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('keeps revisions, entries, dispatches, marks and progress, and the new columns are writable', () => {
    const path = join(dir, REVIEW_CHECKLISTS_DB_FILE)
    const old = new SyncDatabase(path)
    old.exec(REVIEW_CHECKLISTS_SCHEMA_V1)
    old.exec('PRAGMA user_version = 1')
    old
      .prepare(
        `INSERT INTO review_checklists VALUES ('rc_1', 'repo::/w/a', 'a', 1, '2026-12-10', 5, 'b1', 'Bot', 's1',
          NULL, 'title', '["s"]', '[]', '{"erp":"c1"}', '{}', 'cli', NULL)`
      )
      .run()
    old
      .prepare(
        `INSERT INTO review_entry_snapshots VALUES ('rc_1', 0, 'R-0001', 'f1', 'open', 'P1', 'severe', NULL,
          '旧条目', 'x/A.java:1', 'body', 0)`
      )
      .run()
    old
      .prepare(`INSERT INTO review_dispatches (workspace_key, entry_key, fingerprint, at, target_json, session_id, checklist)
        VALUES ('repo::/w/a', 'R-0001', 'f1', 7,
          '{"kind":"bot","botId":"b1","botName":"Starting Bot","chat":"new"}', 's2', 'rc_1')`)
      .run()
    old.prepare(`INSERT INTO review_marks VALUES ('repo::/w/a', 'R-0001', 'f1', 9)`).run()
    old
      .prepare(`INSERT INTO review_progress (workspace_key, entry_id, at, state, by_bot_name, note)
        VALUES ('repo::/w/a', 'R-0001', 11, 'done', 'Dev', 'ok')`)
      .run()
    old.close()

    const db = ReviewChecklistDb.open(path)
    const [row] = db.revisions('repo::/w/a')
    expect([row.id, row.revision, row.commits]).toEqual(['rc_1', 1, { erp: 'c1' }])
    expect(db.entries('rc_1').map((e) => [e.id, e.title, e.repos, e.reposSource])).toEqual([
      ['R-0001', '旧条目', [], null]
    ])
    expect(db.boardState()['repo::/w/a']['R-0001']).toMatchObject({
      dispatches: [{ at: 7 }],
      wontfix: { at: 9 }
    })
    expect(db.progress('repo::/w/a')).toMatchObject([{ id: 'R-0001', state: 'done', at: 11 }])

    db.recordDispatch('repo::/w/a', [{ key: 'R-0001', fingerprint: 'f1' }], {
      at: 12,
      target: { kind: 'worker', agent: 'claude', workspaceId: 'repo::/w/a' },
      sessionId: null,
      checklist: 'rc_1',
      deliveryId: 'bd_1'
    })
    expect(db.boardState()['repo::/w/a']['R-0001'].dispatches).toMatchObject([
      { at: 7 },
      { at: 12, deliveryId: 'bd_1' }
    ])
    expect(db.boardState()['repo::/w/a']['R-0001'].dispatches[0]).not.toHaveProperty('deliveryId')

    db.setDerivedRepos('rc_1', 'R-0001', ['erp'])
    expect(db.entries('rc_1')[0]).toMatchObject({ repos: ['erp'], reposSource: 'derived' })
    db.close()

    const reopened = new SyncDatabase(path)
    expect(reopened.pragma('user_version', { simple: true })).toBe(3)
    reopened.close()
    ReviewChecklistDb.open(path).close()
  })
})
