import { describe, expect, it } from 'vitest'
import { parseReviewChecklist } from '../../../../shared/session-relations/review-checklist'
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'
import {
  attachReviewChecklists,
  buildBoardReviewEntries,
  countUnhandled,
  groupBoardReviewEntries,
  reviewProgressById
} from './orchestration-board-review-checklist'
import { reviewEntryState } from '../../../../shared/session-relations/review-checklist-state'
import {
  REVIEW_ENTRIES_PLACEHOLDER,
  buildReviewDispatchMessages,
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

function file(overrides: Partial<ReviewChecklistFile> = {}): ReviewChecklistFile {
  return {
    id: 'rc_1',
    workspaceKey: 'r1::/w/proj/dev_a',
    revision: 1,
    createdAt: 1,
    reviewer: { botId: 'bot-3', botName: '严谨哥', sessionId: null },
    source: 'cli',
    sourcePath: null,
    checklist: parseReviewChecklist(TEXT, '/h/reviews/2026-12-15/dev_a-TODO.md'),
    carried: [],
    progress: [],
    ...overrides
  }
}

describe('attachReviewChecklists', () => {
  it('groups revisions by the board workspace key, newest revision first', () => {
    const v1 = file()
    const v2 = file({ id: 'rc_2', revision: 2 })
    const other = file({ id: 'rc_3', workspaceKey: 'r1::/w/proj/dev_b' })
    const attached = attachReviewChecklists([v1, other, v2])
    expect(attached.get('worktree:r1::/w/proj/dev_a')?.map((f) => f.id)).toEqual(['rc_2', 'rc_1'])
    expect(attached.get('worktree:r1::/w/proj/dev_b')?.map((f) => f.id)).toEqual(['rc_3'])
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
      wontfixBy: 'reviewer'
    })
    expect(reviewEntryState(entries[0], record({ wontfix: { at: 1 } }), null)).toEqual({
      state: 'wontfix',
      wontfixBy: 'board'
    })
    const progress = {
      id: 'R-0001',
      state: 'working' as const,
      at: 1,
      source: 'cli' as const,
      by: null,
      itemNumber: null,
      itemTitle: null,
      note: null
    }
    expect(reviewEntryState(entries[0], record({ dispatches: [dispatched] }), progress).state).toBe(
      'in-progress'
    )
    expect(reviewEntryState(entries[0], null, { ...progress, state: 'done' as const }).state).toBe(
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
      id: 'rc_0',
      progress: [
        {
          id: 'R-0003',
          state: 'done',
          at: 2,
          source: 'cli',
          by: 'B',
          itemNumber: null,
          itemTitle: null,
          note: 'abc123'
        }
      ]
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
      reviewProgressById([current.progress, older.progress])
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
  const context = { file: current, workspaceName: 'dev_a', workspaceId: 'r1::/w/proj/dev_a' }
  const picked = [current.checklist.entries[0], current.checklist.entries[4]]

  it('merges entries into one message that tells the receiver how to report back', () => {
    const text = initialReviewDispatchText(context, picked, 'merged')
    expect(text).toContain('来源：严谨哥 审查清单第 1 版（审查于 2026-12-15')
    expect(text).toContain('路径简写：uq/ = erp/uq/')
    expect(text).toContain('1. {R-0001} [P1] 甲 — `uq/A.java:1`\n   - 建议：改。')
    expect(text).toContain('2. {R-0005} [坏味道·重复代码] 戊')
    expect(text).toContain('先出方案给主人确认')
    expect(text).toContain('orca review-checklist progress')
    expect(text).toContain(
      'orca review-checklist progress R-0001 R-0005 --workspace id:r1::/w/proj/dev_a --state working'
    )
    expect(text).toContain('progress R-0001 R-0005 --workspace id:r1::/w/proj/dev_a --state done')
    expect(text).not.toContain('<R 编号...>')
    expect(text).toContain('--state done --note')
    expect(text).not.toContain('bot item link')
    expect(text).toContain('不要修改清单')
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
    expect(messages[0].body).toContain(
      'progress R-0001 --workspace id:r1::/w/proj/dev_a --state working'
    )
    expect(messages[1].body).toContain(
      'progress R-0005 --workspace id:r1::/w/proj/dev_a --state done'
    )
    for (const message of messages) {
      expect(message.body).not.toContain('<R 编号...>')
      expect(message.body).not.toContain('{{编号}}')
    }
    expect(messages[0].body).not.toContain('R-0005 --workspace')
  })

  it('recognizes the review-only bot', () => {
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
