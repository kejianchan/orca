import { describe, expect, it } from 'vitest'
import {
  countReviewEntries,
  fnv1a32,
  parseReviewChecklist,
  reviewEntryFingerprint,
  reviewIdsIn
} from './review-checklist'

const LEGACY = `# dev_x 对抗性审查 TODO（2026-12-15）

- 看板状态：待发布
- 审查范围：
  - erp-framework：19 个提交，到 \`34c23ebf\`（93 个文件）
  - erp-html：14 个提交，到 \`c731f24c\`
- 路径简写：\`uq/\` 表示 \`erp-framework/uq/src/\`，\`res/\` 表示 \`erp-framework/res/\`。

## P0

（无）

## P1

- [ ] [P1] 单据可见性为 NULL 时被当成可见 — \`uq/kernel/UqVisibility.java:131\`、\`res/mapper/A.xml:48,196-198\`
  - 失败场景：
    - 某张单据 org_id 为空。

  - 建议：用 coalesce。

- [x] [P1·待确认] CDC 无限重启 — \`uq/sync/Processor.java:62-66\`

## P2

### 同步与对账

- [~] [P2] clear 删掉延后记录 — \`uq/sync/Processor.java:118\`
  - 建议：加条件。

## 代码坏味道（12-15 补审）

### 后端

- [ ] [坏味道·魔法数字] 同一个值写在很多地方
  - \`ErpPartnerMapper.xml:8\` 和 \`.../BillRepo.java:12\`。
- [ ] [坏味道·死代码]
  - 死代码：\`SEARCH\` 没有被使用（\`UnifiedQueryService.java:34\`）。

## 已审未发现问题的部分

- **同步**：没问题。
`

const V1 = `---
orca-review: 1
workspace: "493a7abf::/Users/me/work/dev_x"
workspaceName: dev_x
reviewedAt: 2026-12-16
commits:
  erp-framework: 34c23ebf
pathAliases:
  uq/: erp-framework/uq/src/
---
# dev_x 对抗性审查 TODO（2026-12-16）

## 严重

- [ ] [P0] {R-0003} 新问题 — （见正文）
  - 位置：\`uq/a/B.java:3\`
- [x] [P1] {R-0001} 单据可见性为 NULL 时被当成可见 — \`uq/kernel/UqVisibility.java:131\`

## 建议

- [ ] [P2] {R-0002} clear 删掉延后记录 — \`uq/sync/Processor.java:118\`

## 坏味道

- [~] [坏味道·重复代码] {R-0004} 抄了 7 处 — \`res/x.xml:1\`
`

describe('parseReviewChecklist (older hand-written format)', () => {
  const doc = parseReviewChecklist(LEGACY, '/h/.orca/bots/bot-3/reviews/2026-12-15/dev_x-TODO.md')

  it('falls back to the file name and date directory, and reads aliases and commits from the header', () => {
    expect(doc.format).toBe('legacy')
    expect(doc.workspace).toBeNull()
    expect(doc.workspaceName).toBe('dev_x')
    expect(doc.reviewedAt).toBe('2026-12-15')
    expect(doc.commits).toEqual({ 'erp-framework': '34c23ebf', 'erp-html': 'c731f24c' })
    expect(doc.aliases).toEqual([
      { alias: 'uq/', expansion: 'erp-framework/uq/src/' },
      { alias: 'res/', expansion: 'erp-framework/res/' }
    ])
  })

  it('reads every entry with marks, and groups P0/P1 as severe, P2 as advice, smells as smells', () => {
    expect(doc.entries.map((entry) => [entry.mark, entry.level, entry.group])).toEqual([
      ['open', 'P1', 'severe'],
      ['fixed', 'P1', 'severe'],
      ['wontfix', 'P2', 'advice'],
      ['open', 'smell', 'smell'],
      ['open', 'smell', 'smell']
    ])
    expect(doc.entries[2].subgroup).toBe('同步与对账')
    expect(doc.entries[3].subgroup).toBe('后端')
    expect(countReviewEntries(doc.entries)).toEqual({ open: 3, total: 5 })
  })

  it('keys entries without an id by fingerprint and keeps the body, blank lines included', () => {
    const [first] = doc.entries
    expect(first.id).toBeNull()
    expect(first.key).toBe(`fp:${first.fingerprint}`)
    expect(first.title).toBe('单据可见性为 NULL 时被当成可见')
    expect(first.body).toContain('失败场景')
    expect(first.body).toContain('建议：用 coalesce。')
  })

  it('expands aliases in locations and finds locations in the body when the title line names none', () => {
    expect(doc.entries[0].locations.map((location) => [location.path, location.line])).toEqual([
      ['erp-framework/uq/src/kernel/UqVisibility.java', 131],
      ['erp-framework/res/mapper/A.xml', 48]
    ])
    expect(doc.entries[3].location).toBeNull()
    expect(doc.entries[3].locations.map((location) => location.text)).toEqual([
      'ErpPartnerMapper.xml:8',
      '.../BillRepo.java:12'
    ])
  })

  it('titles an entry that has only a tag from its first bullet', () => {
    expect(doc.entries[4].title).toBe(
      '死代码：`SEARCH` 没有被使用（`UnifiedQueryService.java:34`）。'
    )
  })
})

describe('parseReviewChecklist (current format)', () => {
  const doc = parseReviewChecklist(V1, '/h/reviews/2026-12-16/dev_x-TODO.md')

  it('reads the front matter', () => {
    expect(doc.format).toBe('v1')
    expect(doc.workspace).toBe('493a7abf::/Users/me/work/dev_x')
    expect(doc.reviewedAt).toBe('2026-12-16')
    expect(doc.commits).toEqual({ 'erp-framework': '34c23ebf' })
    expect(doc.aliases).toEqual([{ alias: 'uq/', expansion: 'erp-framework/uq/src/' }])
  })

  it('keys entries by their fixed ids and reads 严重 / 建议 / 坏味道 headings', () => {
    expect(doc.entries.map((entry) => [entry.key, entry.group, entry.mark])).toEqual([
      ['R-0003', 'severe', 'open'],
      ['R-0001', 'severe', 'fixed'],
      ['R-0002', 'advice', 'open'],
      ['R-0004', 'smell', 'wontfix']
    ])
    expect(doc.entries[0].location).toBeNull()
    expect(doc.entries[0].locations[0].path).toBe('erp-framework/uq/src/a/B.java')
  })

  it('gives the same finding the same fingerprint in both formats', () => {
    const legacy = parseReviewChecklist(LEGACY, '/h/reviews/2026-12-15/dev_x-TODO.md')
    expect(doc.entries[1].fingerprint).toBe(legacy.entries[0].fingerprint)
    expect(doc.entries[2].fingerprint).toBe(legacy.entries[2].fingerprint)
  })
})

describe('fingerprints and ids', () => {
  it('hashes UTF-8 bytes with FNV-1a', () => {
    expect(fnv1a32('')).toBe('811c9dc5')
    expect(fnv1a32('a')).toBe('e40c292c')
  })

  it('ignores backticks, spacing, case and line numbers', () => {
    expect(reviewEntryFingerprint('`Foo`  bar', '`a/B.java:1`')).toBe(
      reviewEntryFingerprint('foo bar', 'a/B.java:99')
    )
    expect(reviewEntryFingerprint('foo', 'a/B.java:1')).not.toBe(
      reviewEntryFingerprint('foo', 'a/C.java:1')
    )
  })

  it('finds entry ids in item comments', () => {
    expect(reviewIdsIn('修了 R-0001、R-0003，R-0001 再提一次；X-1 不算')).toEqual([
      'R-0001',
      'R-0003'
    ])
  })
})
