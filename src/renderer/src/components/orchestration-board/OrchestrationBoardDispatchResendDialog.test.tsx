// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BoardDispatchRecord } from '../../../../shared/session-relations/board-dispatch'

const resend = vi.hoisted(() => vi.fn())
vi.mock('@/i18n/use-translate', () => ({
  useTranslate:
    () =>
    (_key: string, fallback: string, options?: Record<string, unknown>): string =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? ''))
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), dismiss: vi.fn() } }))
vi.mock('./orchestration-board-dispatch-ledger', () => ({
  boardBlockedToastId: (id: string) => `t:${id}`,
  boardDispatchTargetName: (record: BoardDispatchRecord) =>
    record.target.kind === 'bot' ? record.target.botName : record.target.agent,
  closeBoardDispatchResend: vi.fn(),
  refreshBoardDispatches: vi.fn().mockResolvedValue(undefined)
}))

const { OrchestrationBoardDispatchResendDialog } =
  await import('./OrchestrationBoardDispatchResendDialog')
const { toast } = await import('sonner')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: a partial dispatch record fixture stands in for the full shape.
const base = {
  id: 'bd_1',
  at: 1,
  target: { kind: 'bot', chat: 'home', botId: 'b1', botName: 'Atlas' },
  subject: 'Done',
  text: 'body',
  segments: [],
  sessionId: null,
  status: 'blocked',
  blockReason: 'nope'
} as unknown as BoardDispatchRecord

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function mount(record: BoardDispatchRecord): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: the window.api stub covers just the calls the dialog makes.
  ;(window as unknown as { api: unknown }).api = {
    aiVault: {
      listReviewChecklists: vi.fn().mockResolvedValue({ homeDir: '/Users/x' }),
      resendBoardDispatch: resend
    }
  }
  render(<OrchestrationBoardDispatchResendDialog record={record} />)
}

it('shows sender, message id and home chat for a blocked mail record, and resends edited text', async () => {
  resend.mockResolvedValue({ ok: true, deliveryId: 'msg_2' })
  mount({ ...base, mail: { messageId: 'msg_1', from: 'worker-7', to: 'bot', type: 'worker_done' } })
  expect(screen.getByText('worker-7')).toBeTruthy()
  expect(screen.getByText('msg_1')).toBeTruthy()
  expect(screen.getByText('Atlas Home Chat')).toBeTruthy()
  expect(screen.getByText('nope')).toBeTruthy()
  fireEvent.change(screen.getByDisplayValue('body'), { target: { value: 'edited' } })
  fireEvent.click(screen.getByText('Send again'))
  await waitFor(() =>
    expect(resend).toHaveBeenCalledWith({ id: 'bd_1', subject: 'Done', text: 'edited' })
  )
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
})

it('keeps the board dispatch dialog unchanged', () => {
  mount(base)
  expect(screen.queryByText('From')).toBeNull()
  expect(screen.queryByText('Message ID')).toBeNull()
  expect(screen.getByText('Atlas')).toBeTruthy()
})
