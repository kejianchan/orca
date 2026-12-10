import { describe, expect, it } from 'vitest'
import { formatAcceptReceipt } from './accept-handler'

const acceptance = {
  kind: 'accepted' as const,
  awaiting: 'review' as const,
  at: Date.UTC(2026, 11, 10, 8),
  by: 'bot:Starting',
  source: 'cli' as const
}

describe('formatAcceptReceipt', () => {
  it('says what was recorded, kept, or removed', () => {
    expect(
      formatAcceptReceipt({ dispatchId: 'ctx_1', acceptance, undone: false, duplicate: false })
    ).toBe(
      'Recorded Dispatch ctx_1 as accepted (it waited on review) at 2026-12-10T08:00:00.000Z by bot:Starting. The worker was not woken.'
    )
    expect(
      formatAcceptReceipt({
        dispatchId: 'ctx_1',
        acceptance: { ...acceptance, note: 'ok' },
        undone: false,
        duplicate: true
      })
    ).toBe(
      'Dispatch ctx_1 was already recorded as accepted at 2026-12-10T08:00:00.000Z by bot:Starting; kept that record. Note: ok'
    )
    expect(
      formatAcceptReceipt({ dispatchId: 'ctx_1', acceptance: null, undone: true, duplicate: false })
    ).toMatch(/^Removed the acceptance of Dispatch ctx_1/)
    expect(
      formatAcceptReceipt({ dispatchId: 'ctx_1', acceptance: null, undone: true, duplicate: true })
    ).toMatch(/no acceptance to remove/)
  })
})
