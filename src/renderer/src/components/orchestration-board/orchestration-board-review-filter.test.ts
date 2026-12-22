import { describe, expect, it } from 'vitest'
import { parseReviewChecklist } from '../../../../shared/session-relations/review-checklist'
import {
  buildBoardReviewEntries,
  filterBoardReviewEntries,
  isReviewEntrySelectable,
  parseReviewIdList,
  pickReviewEntriesByIds
} from './orchestration-board-review-checklist'
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'

const TEXT = `# 审查

## P1

- [ ] [P1] {R-0093} 空指针 — \`a/A.java:1\`
  - 建议：加判空。
- [ ] [P1] {R-0094} 越界 — \`a/B.java:2\`
- [ ] [P1] {R-0095} 泄漏 — \`a/C.java:3\`
- [x] [P1] {R-0009} 已修 — \`a/D.java:4\`
- [~] [P1] {R-0010} 审查方不处理 — \`a/E.java:5\`
`

function entries() {
  const checklist = parseReviewChecklist(TEXT, '/h/reviews/2026-12-15/dev_a-TODO.md')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: a partial checklist fixture stands in for the full file shape.
  const file = { checklist } as unknown as ReviewChecklistFile
  return buildBoardReviewEntries(file, undefined, new Map())
}

const ids = (list: ReturnType<typeof entries>): (string | null)[] => list.map((e) => e.entry.id)

describe('filterBoardReviewEntries', () => {
  it('unhandled hides fixed and wontfix; all shows everything', () => {
    expect(ids(filterBoardReviewEntries(entries(), 'unhandled', ''))).toEqual([
      'R-0093',
      'R-0094',
      'R-0095'
    ])
    expect(filterBoardReviewEntries(entries(), 'all', '')).toHaveLength(5)
  })
  it('a single state shows only that state', () => {
    expect(ids(filterBoardReviewEntries(entries(), 'fixed', ''))).toEqual(['R-0009'])
    expect(ids(filterBoardReviewEntries(entries(), 'wontfix', ''))).toEqual(['R-0010'])
    expect(filterBoardReviewEntries(entries(), 'handled', '')).toEqual([])
  })
  it('keyword matches id, title and body case-insensitively', () => {
    expect(ids(filterBoardReviewEntries(entries(), 'all', 'r-0093'))).toEqual(['R-0093'])
    expect(ids(filterBoardReviewEntries(entries(), 'all', '判空'))).toEqual(['R-0093'])
    expect(ids(filterBoardReviewEntries(entries(), 'all', '越界'))).toEqual(['R-0094'])
  })
  it('every space-separated term must hit, and the status filter still applies', () => {
    expect(ids(filterBoardReviewEntries(entries(), 'all', 'r-0093 空指针'))).toEqual(['R-0093'])
    expect(filterBoardReviewEntries(entries(), 'all', 'r-0093 越界')).toEqual([])
    expect(filterBoardReviewEntries(entries(), 'unhandled', 'r-0009')).toEqual([])
  })
})

describe('select all filtered', () => {
  it('default unhandled filter yields exactly the unhandled selectable entries', () => {
    const visible = filterBoardReviewEntries(entries(), 'unhandled', '')
    const keys = visible.filter(isReviewEntrySelectable).map((e) => e.entry.key)
    expect(keys).toHaveLength(3)
    expect(keys).toEqual(visible.map((e) => e.entry.key))
  })
  it('all filter excludes fixed and reviewer wontfix', () => {
    const keys = filterBoardReviewEntries(entries(), 'all', '')
      .filter(isReviewEntrySelectable)
      .map((e) => e.entry.id)
    expect(keys).toEqual(['R-0093', 'R-0094', 'R-0095'])
  })
})

describe('parseReviewIdList', () => {
  it('splits on every supported separator, upper-cases and de-duplicates', () => {
    expect(parseReviewIdList('r-1,R-2，R-3、R-4;R-5；R-6 R-7\nR-8\tR-9 r-1')).toEqual([
      'R-1',
      'R-2',
      'R-3',
      'R-4',
      'R-5',
      'R-6',
      'R-7',
      'R-8',
      'R-9'
    ])
    expect(parseReviewIdList('  \n ')).toEqual([])
  })
})

describe('pickReviewEntriesByIds', () => {
  it('separates picked, not found and unselectable ids', () => {
    const all = entries()
    const pick = pickReviewEntriesByIds(
      all,
      parseReviewIdList('R-0093,R-0094\nR-0095 R-9999 R-0009 r-0010')
    )
    expect(pick.keys).toHaveLength(3)
    expect(pick.notFound).toEqual(['R-9999'])
    expect(pick.unselectable).toEqual([
      { id: 'R-0009', state: 'fixed' },
      { id: 'R-0010', state: 'wontfix' }
    ])
  })
})
