import { describe, expect, it } from 'vitest'
import type { SessionHookBlock } from '../../../../shared/session-relations/session-hook-block'
import { hookBlockNotifiedText, hookBlockTooltip } from './orchestration-board-hook-block'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test-only: a minimal translate stub stands in for the i18n TFunction.
const t = ((_key: string, fallback: string, vars?: Record<string, string>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => vars?.[k] ?? '')) as never

function makeBlock(over: Partial<SessionHookBlock> = {}): SessionHookBlock {
  return {
    inputKind: 'task-notification',
    reason: 'blocked',
    count: 1,
    latestAt: 1,
    notified: null,
    suppressed: 'no-dispatcher',
    ...over
  }
}

describe('hookBlockNotifiedText', () => {
  it('appends the reminder suffix when reminded is present', () => {
    const block = makeBlock({
      notified: { to: 'term_a', messageId: 'm0' },
      suppressed: null,
      reminded: { to: 'term_b', messageId: 'm1' }
    })
    expect(hookBlockNotifiedText(block, t)).toBe('Notified term_a · Reminder sent to the session')
    expect(hookBlockTooltip(block, t)).toContain('Notified term_a · Reminder sent to the session')
  })

  it('appends the reminder suffix when there was no dispatcher', () => {
    const block = makeBlock({ reminded: { to: 'term_b', messageId: 'm1' } })
    expect(hookBlockNotifiedText(block, t)).toBe(
      'There was no dispatcher to notify · Reminder sent to the session'
    )
  })

  it('keeps the original text without reminded', () => {
    expect(hookBlockNotifiedText(makeBlock(), t)).toBe('There was no dispatcher to notify')
    expect(hookBlockTooltip(makeBlock(), t)).not.toContain('Reminder sent')
  })
})
