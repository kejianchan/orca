import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ReviewChecklistDb } from './review-checklist-db'
import { reviewDraftFromJson } from './review-checklist-draft'
import { backfillDerivedRepos } from './review-checklist-repo-derive'
import { importReviewFiles, writeReview } from './review-checklist-submit'

const KEY = 'repo-1::/w/dev_x'
const NOW = Date.parse('2026-12-20T12:00:00')
const COMMITS = { 'erp-framework': 'a1', 'erp-html': 'b2', erp: 'c3' }

function submit(db: ReviewChecklistDb, review: Record<string, unknown>, dryRun = false) {
  return writeReview(
    db,
    reviewDraftFromJson({ workspaceName: 'dev_x', commits: COMMITS, ...review }, null, NOW),
    {
      workspaceKey: KEY,
      reviewer: { botId: null, botName: null, sessionId: null },
      now: NOW,
      dryRun,
      dropMissing: false,
      source: 'cli',
      sourcePath: null
    }
  )
}

function refusal(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return ''
}

describe('submit refuses entries without a valid repository', () => {
  it('lists every entry that has none or a repository outside the commits, and writes nothing', () => {
    const db = ReviewChecklistDb.open(':memory:')
    const message = refusal(() =>
      submit(db, {
        entries: [
          { tag: 'P1', title: '没写仓库', location: 'a/A.java:1' },
          { tag: 'P2', title: '写错仓库', repos: ['erp-fw', 'erp'] },
          { tag: 'P2', title: '合法', repos: 'erp-html' }
        ]
      })
    )
    expect(message).toContain('共 2 条')
    expect(message).toContain('entries[0]「没写仓库」：缺少 repos')
    expect(message).toContain('entries[1]「写错仓库」：repos 里的 「erp-fw」 不在 commits 里')
    expect(message).not.toContain('合法')
    expect(message).toContain('commits 里允许的仓库：erp-framework、erp-html、erp。')
    expect(db.revisions(KEY)).toEqual([])
  })

  it('refuses a dry run the same way, and refuses empty commits with the way out', () => {
    const db = ReviewChecklistDb.open(':memory:')
    expect(refusal(() => submit(db, { entries: [{ tag: 'P1', title: 't' }] }, true))).toContain(
      '缺少 repos'
    )
    const message = refusal(() =>
      submit(db, { commits: {}, entries: [{ tag: 'P1', title: 't', repos: 'erp' }] })
    )
    expect(message).toContain('commits 是空的')
    expect(message).toContain('「erp」 不在 commits 里')
  })

  it('stores valid repos as explicit and carries a previous entry with its own repository', () => {
    const db = ReviewChecklistDb.open(':memory:')
    submit(db, {
      reviewedAt: '2026-12-10',
      entries: [{ tag: 'P1', title: '甲', repos: ['erp-framework', 'erp'] }]
    })
    submit(db, {
      reviewedAt: '2026-12-11',
      entries: [{ tag: 'P2', title: '乙', repos: 'erp-html' }]
    })
    const [latest] = db.revisions(KEY)
    expect(db.entries(latest.id).map((e) => [e.id, e.repos, e.reposSource, e.carried])).toEqual([
      ['R-0002', ['erp-html'], 'explicit', false],
      ['R-0001', ['erp-framework', 'erp'], 'explicit', true]
    ])
  })
})

describe('import checks only the entries that carry the mark', () => {
  const file = (body: string) => ({
    text: `---\norca-review: 1\nworkspace: "${KEY}"\nworkspaceName: dev_x\nreviewedAt: 2026-12-10\ncommits:\n  erp: c3\n---\n# t\n\n## 严重\n\n${body}\n`,
    sourcePath: '~/r/2026-12-10/dev_x-TODO.md',
    workspaceKey: null,
    reviewer: { botId: null, botName: null, sessionId: null }
  })

  it('rejects the file and names the entry when a marked repository is not in the commits', () => {
    const db = ReviewChecklistDb.open(':memory:')
    const [outcome] = importReviewFiles(
      db,
      [file('- [ ] [P1] {R-0001} {repo: nope} 标题 — `x/A.java:1`')],
      { dryRun: false, now: NOW }
    )
    expect(outcome.status).toBe('rejected')
    expect(outcome.reason).toContain(
      '第 1 条（R-0001）「标题」：{repo: …} 里的 「nope」 不在 commits 里'
    )
    expect(db.revisions(KEY)).toEqual([])
  })

  it('imports entries without a mark and keeps the marked ones as explicit', () => {
    const db = ReviewChecklistDb.open(':memory:')
    const [outcome] = importReviewFiles(
      db,
      [
        file(
          '- [ ] [P1] {R-0001} 旧条目 — `x/A.java:1`\n\n- [ ] [P1] {R-0002} {repo: erp} 新条目 — `x/B.java:1`'
        )
      ],
      { dryRun: false, now: NOW }
    )
    expect(outcome.status).toBe('imported')
    const [row] = db.revisions(KEY)
    expect(db.entries(row.id).map((e) => [e.id, e.repos, e.reposSource])).toEqual([
      ['R-0001', [], null],
      ['R-0002', ['erp'], 'explicit']
    ])
  })
})

describe('deriving the repositories of older entries', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'review-repos-'))
    const put = (path: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), '')
    }
    put('erp-framework/erp-core/src/main/java/BillRouter.java')
    put('erp-framework/erp-unified-query/src/Reconciler.java')
    put('erp-html/src/views/unified-query/partner-refs.vue')
    put('erp-html/src/router/staticRouter.ts')
    put('erp-html/node_modules/pkg/Reconciler.java')
    put('erp/erp-schedulers/src/Job.java')
    put('erp/src/Shared.java')
    put('erp-framework/src/Shared.java')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const entry = (
    title: string,
    location: string | null,
    body = '',
    subgroup: string | null = null
  ) => ({
    tag: 'P2',
    title,
    location,
    body,
    subgroup
  })

  function derive(entries: ReturnType<typeof entry>[], dir: string | null = root) {
    const db = ReviewChecklistDb.open(':memory:')
    const draft = reviewDraftFromJson(
      {
        workspaceName: 'dev_x',
        commits: COMMITS,
        pathAliases: { 'uq/': 'erp-framework/erp-unified-query/src/' },
        entries: entries.map((e) => ({ ...e, repos: 'erp' }))
      },
      null,
      NOW
    )
    // What an older import leaves behind: entries with no repositories at all.
    draft.entries = draft.entries.map((e) => ({ ...e, repos: [], reposSource: null }))
    writeReview(db, draft, {
      workspaceKey: KEY,
      reviewer: { botId: null, botName: null, sessionId: null },
      now: NOW,
      dryRun: false,
      dropMissing: false,
      source: 'import',
      sourcePath: null
    })
    const rows = db.revisions(KEY)
    return backfillDerivedRepos(db, rows, () => dir, NOW).then(() =>
      db.entries(rows[0].id).map((e) => [e.title, e.repos, e.reposSource])
    )
  }

  it('reads a path through a `...` and a repository-first alias', async () => {
    expect(
      await derive([
        entry('甲', '`erp-framework/erp-core/.../BillRouter.java`'),
        entry('乙', '`uq/Reconciler.java:3`')
      ])
    ).toEqual([
      ['甲', ['erp-framework'], 'derived'],
      ['乙', ['erp-framework'], 'derived']
    ])
  })

  it('finds a bare file name, a module directory and a src path in the one repository that has them', async () => {
    expect(
      await derive([
        entry('文件名', null, '- 见 `partner-refs.vue:150`'),
        entry('模块目录', '`erp-schedulers/.../Job.java:24`'),
        entry('src 路径', '`src/router/staticRouter.ts:3`'),
        entry('只有目录', null, '- 看 `erp-core/` 下的实现')
      ])
    ).toEqual([
      ['文件名', ['erp-html'], 'derived'],
      ['模块目录', ['erp'], 'derived'],
      ['src 路径', ['erp-html'], 'derived'],
      ['只有目录', ['erp-framework'], 'derived']
    ])
  })

  it('ignores ignored directories, skips names that exist in several repositories, then uses the heading', async () => {
    expect(
      await derive([
        entry('在 node_modules 里也有', '`Reconciler.java:3`'),
        entry('两个仓库都有', '`Shared.java:1`', '', '后端（erp-framework / erp）'),
        entry('小节只列一个', '`Nowhere.java:1`', '', '前端（erp-html）'),
        entry('完全认不出', '`Nowhere.java:1`', '', '同步与对账')
      ])
    ).toEqual([
      ['在 node_modules 里也有', ['erp-framework'], 'derived'],
      ['两个仓库都有', ['erp-framework', 'erp'], 'derived'],
      ['小节只列一个', ['erp-html'], 'derived'],
      ['完全认不出', [], null]
    ])
  })

  it('files nothing the folder could still improve when the workspace folder is unknown', async () => {
    expect(
      await derive(
        [
          entry('路径首段', '`erp/x/A.java:1`'),
          entry('只有文件名', '`Job.java:1`', '', '前端（erp-html）')
        ],
        null
      )
    ).toEqual([
      ['路径首段', ['erp'], 'derived'],
      ['只有文件名', [], null]
    ])
  })
})
