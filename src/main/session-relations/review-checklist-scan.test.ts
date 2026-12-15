import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  findReviewChecklistPaths,
  readReviewChecklistFiles,
  reviewProgressOf,
  tildePath,
  type ReviewLinkedItemsReader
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
      await writeFile(
        join(root, bot, 'reviews', date, name),
        `# t\n\n## P1\n\n- [ ] [P1] {R-0001} 问题 — \`a/B.java:1\`\n`
      )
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

  it('attaches what the items linking each file report, by either path form', async () => {
    const asked: string[][] = []
    const reader: ReviewLinkedItemsReader = async (refs) => {
      asked.push(...Array.from(refs.values(), (list) => [...list]))
      const newest = join(root, 'bot-3/reviews/2026-12-16/dev_a-TODO.md')
      return new Map([
        [newest, [{ number: 60, title: '修复', status: 'done', texts: ['处理了 R-0001'] }]]
      ])
    }
    const files = await readReviewChecklistFiles(reader, root, root)
    expect(files[0].displayPath).toBe('~/bot-3/reviews/2026-12-16/dev_a-TODO.md')
    expect(files[0].checklist.entries[0].id).toBe('R-0001')
    expect(files[0].progress).toEqual([
      { id: 'R-0001', itemNumber: 60, itemTitle: '修复', itemStatus: 'done' }
    ])
    expect(files[1].progress).toEqual([])
    expect(asked[0]).toEqual([files[0].path, files[0].displayPath])
  })

  it('lets the newest item win for an id two items name', () => {
    expect(
      reviewProgressOf([
        { number: 9, title: 'new', status: 'working', texts: ['R-0001'] },
        { number: 3, title: 'old', status: 'done', texts: ['R-0001, R-0002'] }
      ])
    ).toEqual([
      { id: 'R-0001', itemNumber: 9, itemTitle: 'new', itemStatus: 'working' },
      { id: 'R-0002', itemNumber: 3, itemTitle: 'old', itemStatus: 'done' }
    ])
  })

  it('shortens home paths only under the home directory', () => {
    expect(tildePath('/home/me/x', '/home/me')).toBe('~/x')
    expect(tildePath('/home/meow/x', '/home/me')).toBe('/home/meow/x')
  })
})
