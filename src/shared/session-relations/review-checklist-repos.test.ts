import { describe, expect, it } from 'vitest'
import type { ReviewLocation } from './review-checklist'
import { REVIEW_UNKNOWN_REPO, reviewEntryRepos } from './review-checklist-repos'

function locations(...paths: string[]): { locations: ReviewLocation[] } {
  return { locations: paths.map((path) => ({ text: path, path, line: 1 })) }
}

const three = { commits: { 'erp-framework': 'a1', 'erp-html': 'b2', erp: 'c3' } }

describe('reviewEntryRepos', () => {
  it('reads the repository from the expanded path and returns every one the entry names', () => {
    expect(
      reviewEntryRepos(
        locations('erp-framework/uq/kernel/A.java', 'erp-html/src/B.vue', 'erp-html/src/C.vue'),
        three
      )
    ).toEqual(['erp-framework', 'erp-html'])
  })

  it('only accepts first segments that are keys of the header commits', () => {
    expect(reviewEntryRepos(locations('src/main/A.java', 'erp/x/B.java'), three)).toEqual(['erp'])
  })

  it('puts entries with only a file name or a src path in the unknown group', () => {
    expect(reviewEntryRepos(locations('Foo.vue'), three)).toEqual([REVIEW_UNKNOWN_REPO])
    expect(reviewEntryRepos(locations('src/a/B.ts'), three)).toEqual([REVIEW_UNKNOWN_REPO])
    expect(reviewEntryRepos(locations(), three)).toEqual([REVIEW_UNKNOWN_REPO])
  })

  it('falls back to the only known repository', () => {
    expect(
      reviewEntryRepos(locations('Foo.vue', 'src/a/B.ts'), { commits: { erp: 'c3' } })
    ).toEqual(['erp'])
  })

  it('without commits takes the first segment of any path that has a slash', () => {
    expect(reviewEntryRepos(locations('.../erp-html/a.vue', 'Foo.vue'), { commits: {} })).toEqual([
      'erp-html'
    ])
    expect(reviewEntryRepos(locations('Foo.vue'), { commits: {} })).toEqual([REVIEW_UNKNOWN_REPO])
  })
})
