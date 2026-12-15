import { describe, expect, it } from 'vitest'
import { parseReviewChecklist } from '../../../../shared/session-relations/review-checklist'
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'
import {
  attachReviewChecklists,
  buildBoardReviewEntries,
  countUnhandled,
  groupBoardReviewEntries,
  reviewEntryState,
  reviewProgressById
} from './orchestration-board-review-checklist'
import {
  REVIEW_ENTRIES_PLACEHOLDER,
  buildReviewDispatchMessages,
  defaultReviewBotName,
  initialReviewDispatchText,
  isReviewOnlyBot
} from './orchestration-board-review-dispatch'
import { pickReviewCandidate } from './orchestration-board-review-open'

const TEXT = `# dev_a 审查

- 路径简写：\`uq/\` 表示 \`erp/uq/\`。

## P1

- [ ] [P1] {R-0001} 甲 — \`uq/A.java:1\`
  - 建议：改。
- [x] [P1] {R-0002} 乙 — \`uq/B.java:2\`

## P2

- [ ] [P2] {R-0003} 丙 — \`uq/C.java:3\`
- [~] [P2] {R-0004} 丁 — \`uq/D.java:4\`

## 坏味道

- [ ] [坏味道·重复代码] {R-0005} 戊 — （见正文）
  - \`uq/E.java:5\`
`

function file(
  overrides: Partial<ReviewChecklistFile> & { text?: string; path?: string } = {}
): ReviewChecklistFile {
  const path = overrides.path ?? '/h/.orca/bots/bot-3/reviews/2026-12-15/dev_a-TODO.md'
  return {
    path,
    displayPath: path.replace('/h', '~'),
    reviewer: 'bot-3',
    modifiedAt: 1,
    checklist: parseReviewChecklist(overrides.text ?? TEXT, path),
    progress: [],
    ...overrides
  }
}

describe('attachReviewChecklists', () => {
  const workspaces = [
    { key: 'worktree:r1::/w/startthing/dev_a', name: 'dev_a', path: '/w/startthing/dev_a' },
    { key: 'worktree:r2::/w/x/shared', name: 'shared', path: '/w/x/shared' },
    { key: 'folder:f1', name: 'shared', path: '/w/y/shared' }
  ]

  it('matches an older checklist by its file name to the one workspace of that name', () => {
    const attached = attachReviewChecklists([file()], workspaces)
    expect([...attached.keys()]).toEqual(['worktree:r1::/w/startthing/dev_a'])
  })

  it('matches nothing when two workspaces share the name', () => {
    const shared = file({ path: '/h/reviews/2026-12-15/shared-TODO.md' })
    expect(attachReviewChecklists([shared], workspaces).size).toBe(0)
  })

  it('uses the front matter workspace key first, and lists the newest review first', () => {
    const v1 = file({
      path: '/h/reviews/2026-12-16/whatever-TODO.md',
      text: `---\norca-review: 1\nworkspace: r1::/w/startthing/dev_a\nreviewedAt: 2026-12-16\n---\n${TEXT}`
    })
    const attached = attachReviewChecklists([file(), v1], workspaces)
    expect(attached.get('worktree:r1::/w/startthing/dev_a')?.map((f) => f.path)).toEqual([
      v1.path,
      file().path
    ])
  })
})

describe('entry state', () => {
  const entries = file().checklist.entries
  const record = (overrides = {}) => ({
    fingerprint: 'f',
    dispatches: [],
    wontfix: null,
    ...overrides
  })
  const dispatched = {
    at: 1,
    target: { kind: 'bot' as const, botId: 'b', botName: 'B', chat: 'new' as const },
    sessionId: null,
    checklist: ''
  }

  it("puts the reviewer's marks first, then the owner's won't fix, then item progress, then dispatch", () => {
    expect(reviewEntryState(entries[1], record({ wontfix: { at: 1 } }), null).state).toBe('fixed')
    expect(reviewEntryState(entries[3], null, null)).toEqual({
      state: 'wontfix',
      wontfixBy: 'file'
    })
    expect(reviewEntryState(entries[0], record({ wontfix: { at: 1 } }), null)).toEqual({
      state: 'wontfix',
      wontfixBy: 'board'
    })
    const progress = { id: 'R-0001', itemNumber: 5, itemTitle: 't', itemStatus: 'working' }
    expect(reviewEntryState(entries[0], record({ dispatches: [dispatched] }), progress).state).toBe(
      'in-progress'
    )
    expect(reviewEntryState(entries[0], null, { ...progress, itemStatus: 'done' }).state).toBe(
      'handled'
    )
    expect(reviewEntryState(entries[0], record({ dispatches: [dispatched] }), null).state).toBe(
      'dispatched'
    )
    expect(reviewEntryState(entries[0], null, null).state).toBe('open')
  })

  it('finds a record kept under an older fingerprint key, and progress from any of the workspace checklists', () => {
    const current = file()
    const older = file({
      path: '/h/reviews/2026-12-14/dev_a-TODO.md',
      progress: [{ id: 'R-0003', itemNumber: 7, itemTitle: 't', itemStatus: 'done' }]
    })
    const first = current.checklist.entries[0]
    const built = buildBoardReviewEntries(
      current,
      {
        [`fp:${first.fingerprint}`]: record({
          fingerprint: first.fingerprint,
          dispatches: [dispatched]
        })
      },
      reviewProgressById([current, older])
    )
    expect(built.map((entry) => entry.state)).toEqual([
      'dispatched',
      'fixed',
      'handled',
      'wontfix',
      'open'
    ])
    expect(countUnhandled(built)).toBe(2)
    expect(
      groupBoardReviewEntries(built).map((group) => [
        group.id,
        group.entries.length,
        group.unhandled
      ])
    ).toEqual([
      ['severe', 2, 1],
      ['advice', 2, 0],
      ['smell', 1, 1]
    ])
  })
})

describe('dispatch messages', () => {
  const current = file()
  const context = { file: current, workspaceName: 'dev_a', workspaceId: 'r1::/w/startthing/dev_a' }
  const picked = [current.checklist.entries[0], current.checklist.entries[4]]

  it('merges entries into one message that tells the receiver how to report back', () => {
    const text = initialReviewDispatchText(context, picked, 'merged')
    expect(text).toContain(
      '来源：严谨哥审查清单 ~/.orca/bots/bot-3/reviews/2026-12-15/dev_a-TODO.md'
    )
    expect(text).toContain('路径简写：uq/ = erp/uq/')
    expect(text).toContain('1. {R-0001} [P1] 甲 — `uq/A.java:1`\n   - 建议：改。')
    expect(text).toContain('2. {R-0005} [坏味道·重复代码] 戊')
    expect(text).toContain('先出方案给主人确认')
    expect(text).toContain(
      'orca bot item link <n> --file ~/.orca/bots/bot-3/reviews/2026-12-15/dev_a-TODO.md'
    )
    expect(text).toContain('不要修改清单文件本身')
    const messages = buildReviewDispatchMessages(context, picked, 'merged', text)
    expect(messages).toHaveLength(1)
    expect(messages[0].subject).toBe('修复 dev_a 审查清单 2 项（P1×1, 坏味道×1）')
    expect(messages[0].entries.map((entry) => entry.key)).toEqual(['R-0001', 'R-0005'])
  })

  it('sends one message per entry from the template, filling the placeholder', () => {
    const template = initialReviewDispatchText(context, picked, 'each')
    expect(template).toContain(REVIEW_ENTRIES_PLACEHOLDER)
    const messages = buildReviewDispatchMessages(context, picked, 'each', template)
    expect(messages.map((message) => message.entries[0].key)).toEqual(['R-0001', 'R-0005'])
    expect(messages[1].body).toContain('1. {R-0005}')
    expect(messages[1].body).not.toContain(REVIEW_ENTRIES_PLACEHOLDER)
  })

  it('picks the bot by project directory and recognizes the reviewer', () => {
    expect(
      defaultReviewBotName('/Users/me/Documents/workspace/startthing/information/developer/dev_a')
    ).toBe('Starting Bot')
    expect(defaultReviewBotName('/Users/me/Documents/workspace/chen')).toBe('Chen')
    expect(defaultReviewBotName('/tmp/other')).toBeNull()
    expect(isReviewOnlyBot({ name: '严谨哥' })).toBe(true)
    expect(isReviewOnlyBot({ name: 'Chen' })).toBe(false)
  })
})

describe('pickReviewCandidate', () => {
  it('resolves a bare or shortened path to the shortest listed file ending with it', () => {
    const listed = ['a/x/BillRepo.java', 'b/BillRepo.java', 'c/NotBillRepo.java']
    expect(pickReviewCandidate(listed, 'BillRepo.java')).toBe('b/BillRepo.java')
    expect(pickReviewCandidate(listed, 'erp-core/.../x/BillRepo.java')).toBe('a/x/BillRepo.java')
    expect(pickReviewCandidate(listed, 'Missing.java')).toBeNull()
  })
})
