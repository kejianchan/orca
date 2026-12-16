import { homedir } from 'node:os'
import { replaceHomePrefix } from '../../../../../shared/session-relations/review-checklist-home-path'
import type { MessageRow } from '../../db/orchestration-records'

/** The message as a session is shown it: the home directory written as `~`. The stored row is left alone. */
export function withHomeAsTilde(msg: MessageRow, home: string = homedir()): MessageRow {
  return {
    ...msg,
    subject: replaceHomePrefix(msg.subject, home),
    body: replaceHomePrefix(msg.body, home),
    payload: msg.payload ? replaceHomePrefix(msg.payload, home) : msg.payload
  }
}
