import { describe, expect, it } from 'vitest'
import {
  formatAcceptNext,
  formatClosedQuestionReplyRefusal,
  formatFinishedReportReplyRefusal
} from './orchestration-report-follow-up'

describe('finished dispatch refusals', () => {
  it('names the accept step for a report that waits on review, and keeps the old ending otherwise', () => {
    const send = { kind: 'send', dispatchId: 'ctx_1', active: false } as const
    expect(formatFinishedReportReplyRefusal('ctx_1', send, 'review')).toBe(
      "The task behind this report (Dispatch ctx_1) finished, so a reply would never reach its worker; nothing was sent. To give this worker more work: orca orchestration send --to dispatch:ctx_1 --subject '...' --body '...'. To record that the user accepted the result without waking the worker: orca orchestration accept --dispatch ctx_1 [--note '...']."
    )
    expect(formatFinishedReportReplyRefusal('ctx_1', send)).toMatch(
      /To just acknowledge the report, do nothing\.$/
    )
  })

  it('explains a reply to a question closed with its Dispatch and gives both next steps', () => {
    const text = formatClosedQuestionReplyRefusal(
      'msg_q',
      'ctx_1',
      { kind: 'send', dispatchId: 'ctx_1', active: false },
      'reply'
    )
    expect(text).toContain(
      "Question msg_q was closed when Dispatch ctx_1 finished (its report waits on the user's reply)"
    )
    expect(text).toContain('orca orchestration send --to dispatch:ctx_1')
    expect(text).toContain(
      'To record that the user answered it without waking the worker: orca orchestration accept --dispatch ctx_1'
    )
  })

  it('points at the running follow-up instead of the finished Dispatch', () => {
    const text = formatClosedQuestionReplyRefusal('msg_q', 'ctx_1', {
      kind: 'send',
      dispatchId: 'ctx_2',
      active: true
    })
    expect(text).toContain('Its follow-up ctx_2 is running; to message it:')
    expect(text).not.toContain('accept --dispatch')
  })

  it('formats the accept step with a custom CLI name', () => {
    expect(formatAcceptNext('ctx_9', 'review', 'orca-dev')).toBe(
      "To record that the user accepted the result without waking the worker: orca-dev orchestration accept --dispatch ctx_9 [--note '...']."
    )
  })
})
