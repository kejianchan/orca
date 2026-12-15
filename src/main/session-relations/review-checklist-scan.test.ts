import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  findReviewChecklistPaths,
  findUnimportedReviewFiles,
  reviewProgressOf,
  tildePath
} from './review-checklist-scan'

describe('review checklist scan', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'review-checklist-scan-'))
    for (const [bot, date, name] of [
      ['bot-3', '2026-12-15', 'dev_a-TODO.md'],
      ['bot-3', '2026-12-16', 'dev_a-TODO.md'],
      ['bot-3', '2026-12-16', 'dev_a-TODO.v1-preview.md'],
      ['bot-3', 'notes', 'x-TODO.md'],
      ['bot-1', '2026-12-14', 'dev_b-TODO.md']
    ]) {
      await mkdir(join(root, bot, 'reviews', date), { recursive: true })
      await writeFile(join(root, bot, 'reviews', date, name), '# t\n')
    }
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('finds only dated `-TODO.md` checklists, newest first', async () => {
    const found = await findReviewChecklistPaths(root)
    expect(found.map(({ path, reviewer }) => [path.slice(root.length), reviewer])).toEqual([
      ['/bot-3/reviews/2026-12-16/dev_a-TODO.md', 'bot-3'],
      ['/bot-3/reviews/2026-12-15/dev_a-TODO.md', 'bot-3'],
      ['/bot-1/reviews/2026-12-14/dev_b-TODO.md', 'bot-1']
    ])
  })

  it('lists what was not imported yet, oldest first, matching either path form', async () => {
    const imported = new Set(['~/bot-3/reviews/2026-12-15/dev_a-TODO.md'])
    const left = await findUnimportedReviewFiles(imported, root, root)
    expect(left.map((file) => file.displayPath)).toEqual([
      '~/bot-1/reviews/2026-12-14/dev_b-TODO.md',
      '~/bot-3/reviews/2026-12-16/dev_a-TODO.md'
    ])
  })

  it('lets the newest item win for an id two items name, and reads only done as done', () => {
    expect(
      reviewProgressOf([
        { number: 9, title: 'new', status: 'in-progress', texts: ['R-0001'] },
        { number: 3, title: 'old', status: 'done', texts: ['R-0001, R-0002'] }
      ]).map(({ id, state, itemNumber, source }) => ({ id, state, itemNumber, source }))
    ).toEqual([
      { id: 'R-0001', state: 'working', itemNumber: 9, source: 'item' },
      { id: 'R-0002', state: 'done', itemNumber: 3, source: 'item' }
    ])
  })

  it('shortens home paths only under the home directory', () => {
    expect(tildePath('/home/me/x', '/home/me')).toBe('~/x')
    expect(tildePath('/home/meow/x', '/home/me')).toBe('/home/meow/x')
  })
})
