// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { parseReviewChecklist } from '../../../../shared/session-relations/review-checklist'
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'

vi.mock('@/i18n/i18n', () => ({
  i18n: { resolvedLanguage: 'zh-CN', language: 'zh-CN' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

const { ReviewIdPickDialog } = await import('./OrchestrationBoardReviewBatchDialogs')
const { buildBoardReviewEntries } = await import('./orchestration-board-review-checklist')

afterEach(cleanup)

it('lists not-found and unselectable ids and keeps the box open', () => {
  const checklist = parseReviewChecklist(
    '## P1\n\n- [ ] [P1] {R-0093} 甲 — `a/A.java:1`\n- [x] [P1] {R-0009} 乙 — `a/B.java:2`\n',
    '/h/reviews/2026-12-15/dev_a-TODO.md'
  )
  const all = buildBoardReviewEntries(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: a partial checklist fixture stands in for the full file shape.
    { checklist } as unknown as ReviewChecklistFile,
    undefined,
    new Map()
  )
  const onPick = vi.fn()
  const onClose = vi.fn()
  render(<ReviewIdPickDialog entries={all} onPick={onPick} onClose={onClose} />)
  fireEvent.change(screen.getByLabelText('审查条目编号'), {
    target: { value: 'r-0093 R-9999 R-0009' }
  })
  fireEvent.click(screen.getByText('选中'))
  expect(onPick).toHaveBeenCalledWith([all[0]!.entry.key])
  expect(screen.getByText('未找到：R-9999')).toBeTruthy()
  expect(screen.getByText('不可选：R-0009（复审已修）')).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
})
