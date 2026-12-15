import { homedir } from 'node:os'
import { expect, it } from 'vitest'
import type { MessageRow } from '../../db/orchestration-records'
import { formatMessageBannerWithContent } from './message-formatting'

const REPORT = `${homedir()}/x/report.md`

function row(): MessageRow {
  return {
    id: 'msg_1',
    run_id: 'run_1',
    from_handle: 'term_abc',
    to_handle: 'orca_session_id:11111111-1111-4111-8111-111111111111',
    subject: `Done, see ${REPORT}`,
    body: `Report at ${REPORT}`,
    type: 'worker_done',
    priority: 'normal',
    thread_id: null,
    payload: JSON.stringify({ reportPath: REPORT }),
    read: 0,
    sequence: 1,
    created_at: '2026-11-21T00:00:00.000Z',
    delivered_at: null,
    sender_pane_key: null,
    whole_offer_operation_id: null
  }
}

it('shows the home directory as ~ and keeps the content ranges in step with the text', () => {
  const original = row()
  const { text, content } = formatMessageBannerWithContent(original)
  expect(text).not.toContain(homedir())
  expect(text).toContain('Report at ~/x/report.md')
  expect(text.slice(...content.subject)).toBe('Done, see ~/x/report.md')
  expect(text.slice(...(content.body ?? [0, 0]))).toBe('Report at ~/x/report.md')
  expect(text.slice(...(content.payload ?? [0, 0]))).toBe('{"reportPath":"~/x/report.md"}')
  // The stored row is not touched.
  expect(original).toEqual(row())
})
