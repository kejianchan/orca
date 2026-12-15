import { describe, expect, it } from 'vitest'
import { ReviewChecklistDb } from './review-checklist-db'
import { reviewDraftFromJson } from './review-checklist-draft'
import { importReviewFiles, reportReviewProgress, writeReview } from './review-checklist-submit'
import { listReviews, readReviewBoard, showReview } from './review-checklist-read'
import { parseReviewChecklist } from '../../shared/session-relations/review-checklist'

const KEY = 'repo-1::/w/proj/dev_a'
const NOW = Date.parse('2026-12-20T12:00:00')
const NO_PROJECT = { project: null, projectOf: () => ({ key: 'p', name: 'P' }) }
const REVIEWER = { botId: 'b1', botName: '审查甲', sessionId: 's1' }

const order = {
  tag: 'P1',
  title: '订单金额未校验负数',
  location: 'src/order/Order.java:10',
  body: ['可以下出负数订单'],
  repos: 'src'
}
const retry = {
  tag: 'P2',
  title: '重试没有上限',
  location: 'src/job/Job.java:20',
  body: ['一直重试'],
  repos: 'src'
}
const dup = {
  tag: '坏味道·重复代码',
  title: '两处相同的拼接',
  location: 'src/util/Text.java:5',
  body: ['重复'],
  repos: 'src'
}

function submit(
  db: ReviewChecklistDb,
  review: Record<string, unknown>,
  options: { dropMissing?: boolean; dryRun?: boolean } = {}
) {
  return writeReview(
    db,
    reviewDraftFromJson({ workspaceName: 'dev_a', commits: { src: 'c1' }, ...review }, null, NOW),
    {
      workspaceKey: KEY,
      reviewer: REVIEWER,
      now: NOW,
      dryRun: options.dryRun === true,
      dropMissing: options.dropMissing === true,
      source: 'cli',
      sourcePath: null
    }
  )
}

const idsOf = (db: ReviewChecklistDb, revision = 0) =>
  db.entries(db.revisions(KEY)[revision].id).map((e) => [e.id, e.mark, e.carried, e.title])

describe('revision delta on the board', () => {
  it('is null for the first revision and lists new and newly fixed ids for the second', async () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order, retry] })
    submit(db, {
      reviewedAt: '2026-12-11',
      entries: [{ ...order, status: 'fixed' }, retry, dup]
    })
    const { files } = await readReviewBoard(db, null, '/nonexistent/bots')
    expect(files.map((file) => [file.revision, file.delta])).toEqual([
      [2, { added: ['R-0003'], fixed: ['R-0001'] }],
      [1, null]
    ])
  })
})

describe('listing by project', () => {
  it('filters by project name ignoring case and groups the rest by project', async () => {
    const db = ReviewChecklistDb.open(':memory:')
    const keys = ['r1::/w/zeta/a', 'r1::/w/alpha/b', 'r1::/w/alpha/a', 'gone::/x']
    for (const key of keys) {
      writeReview(
        db,
        reviewDraftFromJson(
          {
            workspaceName: key.slice(-1),
            reviewedAt: '2026-12-10',
            commits: { src: 'c1' },
            entries: [order]
          },
          null,
          NOW
        ),
        {
          workspaceKey: key,
          reviewer: REVIEWER,
          now: NOW,
          dryRun: false,
          dropMissing: false,
          source: 'cli',
          sourcePath: null
        }
      )
    }
    const projectOf = (key: string) =>
      key.includes('/zeta/')
        ? { key: 'repo:z', name: 'Zeta' }
        : key.includes('/alpha/')
          ? { key: 'repo:a', name: 'Alpha' }
          : { key: 'unregistered', name: '未登记' }
    const request = { workspaceKey: null, openOnly: false, projectOf }
    const all = await listReviews(db, { ...request, project: null }, null)
    expect(
      all.scope === 'all' && all.workspaces.map((w) => `${w.project.name}/${w.workspaceName}`)
    ).toEqual(['Alpha/a', 'Alpha/b', 'Zeta/a', '未登记/x'])
    const alpha = await listReviews(db, { ...request, project: 'aLPHA' }, null)
    expect(alpha.scope === 'all' && alpha.workspaces.map((w) => w.workspaceName)).toEqual([
      'a',
      'b'
    ])
  })
})

describe('submitting a review', () => {
  it('numbers a first review from R-0001', () => {
    const db = ReviewChecklistDb.open(':memory:')
    const result = submit(db, { reviewedAt: '2026-12-10', entries: [order, retry, dup] })
    expect(result).toMatchObject({ revision: 1, added: ['R-0001', 'R-0002', 'R-0003'], reused: [] })
  })

  it('keeps an id when only the line number moved or the title was reworded in the same file and level', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order, retry, dup] })
    const result = submit(db, {
      reviewedAt: '2026-12-11',
      entries: [
        { ...order, location: 'src/order/Order.java:44' },
        { ...retry, title: '重试次数没有上限' },
        {
          tag: 'P2',
          title: '新发现：缓存不失效',
          location: 'src/cache/Cache.java:3',
          body: ['x'],
          repos: 'src'
        }
      ]
    })
    expect(result.reused).toEqual(['R-0001', 'R-0002'])
    expect(result.added).toEqual(['R-0004'])
    // The one it did not report stays, open, and is listed for the reviewer to confirm.
    expect(result.confirm).toEqual([{ id: 'R-0003', title: '两处相同的拼接' }])
    expect(idsOf(db)).toEqual([
      ['R-0001', 'open', false, '订单金额未校验负数'],
      ['R-0002', 'open', false, '重试次数没有上限'],
      ['R-0004', 'open', false, '新发现：缓存不失效'],
      ['R-0003', 'open', true, '两处相同的拼接']
    ])
  })

  it('reports what a re-review confirmed fixed', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order, retry] })
    const result = submit(db, {
      reviewedAt: '2026-12-11',
      entries: [{ ...order, status: 'fixed' }, retry]
    })
    expect(result.fixed).toEqual([{ id: 'R-0001', title: '订单金额未校验负数' }])
    expect(idsOf(db)[0]).toEqual(['R-0001', 'fixed', false, '订单金额未校验负数'])
  })

  it("keeps the reviewer's won't-fix whether the next review reports the entry again or not", () => {
    const db = ReviewChecklistDb.open(':memory:')
    const [imported] = importReviewFiles(
      db,
      [
        {
          text: [
            '---',
            'orca-review: 1',
            `workspace: "${KEY}"`,
            'workspaceName: dev_a',
            'reviewedAt: 2026-12-10',
            '---',
            '# t',
            '',
            '## 严重',
            '',
            '- [~] [P1] {R-0001} 暂不处理的问题 — `src/a/A.java:1`',
            '- [ ] [P1] {R-0002} 另一个问题 — `src/a/B.java:1`',
            ''
          ].join('\n'),
          sourcePath: '~/bots/b1/reviews/2026-12-10/dev_a-TODO.md',
          workspaceKey: null,
          reviewer: REVIEWER
        }
      ],
      { dryRun: false, now: NOW }
    )
    expect(imported.status).toBe('imported')
    submit(db, {
      reviewedAt: '2026-12-11',
      entries: [{ tag: 'P1', title: '暂不处理的问题', location: 'src/a/A.java:1', repos: 'src' }]
    })
    expect(idsOf(db)[0]).toEqual(['R-0001', 'wontfix', false, '暂不处理的问题'])
    submit(db, { reviewedAt: '2026-12-12', entries: [] })
    expect(idsOf(db).find((row) => row[0] === 'R-0001')).toEqual([
      'R-0001',
      'wontfix',
      true,
      '暂不处理的问题'
    ])
  })

  it('refuses status wontfix from a reviewer', () => {
    const db = ReviewChecklistDb.open(':memory:')
    expect(() =>
      submit(db, { reviewedAt: '2026-12-10', entries: [{ ...order, status: 'wontfix' }] })
    ).toThrow(/只能由主人在看板上标/)
    expect(db.revisions(KEY)).toEqual([])
  })

  it('replaces the same day instead of adding a revision, and gives the same result twice', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order] })
    const review = { reviewedAt: '2026-12-11', entries: [order, retry, dup] }
    submit(db, review)
    const first = { revisions: db.revisions(KEY).map((r) => [r.revision, r.id]), rows: idsOf(db) }
    const again = submit(db, review)
    expect(again.replaced).toBe(true)
    expect({
      revisions: db.revisions(KEY).map((r) => [r.revision, r.id]),
      rows: idsOf(db)
    }).toEqual(first)
    expect(first.revisions.map(([revision]) => revision)).toEqual([2, 1])
    expect(first.rows.map((row) => row[0])).toEqual(['R-0001', 'R-0002', 'R-0003'])
  })

  it('numbers new findings after the highest id any revision used', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order, retry, dup] })
    submit(db, { reviewedAt: '2026-12-11', entries: [order] }, { dropMissing: true })
    const result = submit(db, {
      reviewedAt: '2026-12-12',
      entries: [order, { tag: 'P2', title: '全新的问题', location: 'src/n/N.java:1', repos: 'src' }]
    })
    expect(result.added).toEqual(['R-0004'])
  })

  it('drops what this review did not report only with dropMissing', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, { reviewedAt: '2026-12-10', entries: [order, retry] })
    const result = submit(db, { reviewedAt: '2026-12-11', entries: [order] }, { dropMissing: true })
    expect(result.dropped).toEqual(['R-0002'])
    expect(idsOf(db).map((row) => row[0])).toEqual(['R-0001'])
  })

  it('writes nothing on a dry run, and refuses a date before the latest revision', () => {
    const db = ReviewChecklistDb.open(':memory:')
    expect(
      submit(db, { reviewedAt: '2026-12-10', entries: [order] }, { dryRun: true })
    ).toMatchObject({
      dryRun: true,
      revision: 1
    })
    expect(db.revisions(KEY)).toEqual([])
    submit(db, { reviewedAt: '2026-12-10', entries: [order] })
    expect(() => submit(db, { reviewedAt: '2026-12-09', entries: [order] })).toThrow(/早于/)
  })

  it('refuses one id named twice', () => {
    const db = ReviewChecklistDb.open(':memory:')
    expect(() =>
      submit(db, {
        reviewedAt: '2026-12-10',
        entries: [
          { ...order, id: 'R-0050' },
          { ...retry, id: 'R-0050' }
        ]
      })
    ).toThrow(/R-0050.*两次/)
  })
})

describe('reading and reporting on stored reviews', () => {
  it('round-trips submit, list, progress and show', async () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, {
      reviewedAt: '2026-12-10',
      title: '标题',
      summary: ['范围'],
      entries: [order, retry]
    })
    expect(
      await listReviews(db, { workspaceKey: null, openOnly: true, ...NO_PROJECT }, null)
    ).toMatchObject({
      scope: 'all',
      workspaces: [
        { workspaceName: 'dev_a', revision: 1, open: 2, total: 2, reviewerName: '审查甲' }
      ]
    })
    expect(() =>
      reportReviewProgress(db, {
        workspaceKey: KEY,
        ids: ['R-0001', 'R-0099'],
        state: 'done',
        by: REVIEWER,
        itemNumber: null,
        note: null,
        now: 1
      })
    ).toThrow(/R-0099/)
    reportReviewProgress(db, {
      workspaceKey: KEY,
      ids: ['R-0001'],
      state: 'working',
      by: REVIEWER,
      itemNumber: 7,
      note: '在改',
      now: 1
    })
    reportReviewProgress(db, {
      workspaceKey: KEY,
      ids: ['R-0001'],
      state: 'done',
      by: REVIEWER,
      itemNumber: 7,
      note: null,
      now: 2
    })
    db.setWontfix(
      KEY,
      [{ key: 'R-0002', fingerprint: db.entries(db.revisions(KEY)[0].id)[1].fingerprint }],
      true,
      3
    )
    const listed = await listReviews(
      db,
      { workspaceKey: KEY, openOnly: false, ...NO_PROJECT },
      null
    )
    expect(listed).toMatchObject({
      scope: 'workspace',
      workspace: { open: 0, total: 2 },
      entries: [
        { id: 'R-0001', state: 'handled', stateLabel: '已处理', handledBy: '审查甲' },
        { id: 'R-0002', state: 'wontfix' }
      ]
    })
    const shown = await showReview(db, { workspaceKey: KEY, revision: null, format: 'md' })
    const reread = parseReviewChecklist(shown.markdown ?? '', 'x/2026-12-10/dev_a-TODO.md')
    expect(reread.entries.map((e) => [e.id, e.title, e.location])).toEqual([
      ['R-0001', '订单金额未校验负数', '`src/order/Order.java:10`'],
      ['R-0002', '重试没有上限', '`src/job/Job.java:20`']
    ])
    expect(shown.markdown).toContain('审查甲复审确认已修')
  })
})
