import { describe, expect, it } from 'vitest'
import { parseReviewChecklist, reviewEntryFingerprint } from './review-checklist'
import { normalizeReviewInputEntry } from './review-checklist-ids'
import { renderReviewChecklist } from './review-checklist-render'

const MARKED = [
  '- [ ] [P1] {R-0001} {repo: erp-framework, erp} 金额未校验 — `uq/Foo.java:12`',
  '  - 依据'
].join('\n')
const PLAIN = MARKED.replace('{repo: erp-framework, erp} ', '')

describe('the {repo: …} mark', () => {
  it('is read into repos, kept out of the title, and does not move the fingerprint', () => {
    const [marked] = parseReviewChecklist(MARKED, 'a/2026-12-01/w-TODO.md').entries
    const [plain] = parseReviewChecklist(PLAIN, 'a/2026-12-01/w-TODO.md').entries
    expect(marked).toMatchObject({
      id: 'R-0001',
      title: '金额未校验',
      repos: ['erp-framework', 'erp'],
      reposSource: 'explicit'
    })
    expect(plain).toMatchObject({ repos: [], reposSource: null })
    expect(marked.fingerprint).toBe(plain.fingerprint)
    expect(marked.fingerprint).toBe(
      reviewEntryFingerprint('金额未校验', '`uq/Foo.java:12`', '- 依据')
    )
  })

  it('reads full-width separators and the mark without an id', () => {
    const [entry] = parseReviewChecklist(
      '- [ ] [P2] {repo: a，b、c} 标题 — `x/Y.java:1`',
      'a/2026-12-01/w-TODO.md'
    ).entries
    expect(entry).toMatchObject({ id: null, title: '标题', repos: ['a', 'b', 'c'] })
  })

  it('renders back the explicit repos only, and reads the same entry again', () => {
    const entry = normalizeReviewInputEntry(
      {
        tag: 'P1',
        title: '金额未校验',
        location: 'uq/Foo.java:12',
        repos: ['erp-framework', 'erp']
      },
      0
    )
    const doc = {
      workspace: 'k::/w',
      workspaceName: 'w',
      reviewedAt: '2026-12-01',
      commits: { erp: 'c1' },
      aliases: {},
      item: null,
      title: 't',
      summary: [],
      notes: [],
      entries: [{ ...entry, id: 'R-0001', mark: 'open' as const, carried: false }]
    }
    const text = renderReviewChecklist(doc)
    expect(text).toContain(
      '- [ ] [P1] {R-0001} {repo: erp-framework, erp} 金额未校验 — `uq/Foo.java:12`'
    )
    const [again] = parseReviewChecklist(text, 'a/2026-12-01/w-TODO.md').entries
    expect([again.repos, again.title, again.fingerprint]).toEqual([
      ['erp-framework', 'erp'],
      '金额未校验',
      entry.fingerprint
    ])
    const derived = { ...doc.entries[0], reposSource: 'derived' as const }
    expect(renderReviewChecklist({ ...doc, entries: [derived] })).not.toContain('{repo:')
  })
})
