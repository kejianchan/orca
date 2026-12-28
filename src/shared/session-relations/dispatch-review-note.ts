import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import type { DispatchReviewNote } from './dispatch-review-types'

const LINE_WORDS: Record<DispatchReviewNote['kind'], string> = {
  accepted: 'Acceptance recorded',
  answered: 'Answer recorded',
  changes: 'Changes requested',
  needs_you: 'Needs you'
}

function isNoteKind(kind: unknown): kind is DispatchReviewNote['kind'] {
  return typeof kind === 'string' && Object.hasOwn(LINE_WORDS, kind)
}

/** `text` is what a client that predates the note paints. */
export function dispatchReviewNoteBody(
  note: DispatchReviewNote
): AgentJournalPlainStatusItem & { dispatchReview: DispatchReviewNote } {
  return { kind: 'status', text: `${LINE_WORDS[note.kind]}: ${note.title}`, dispatchReview: note }
}

/** The delivery record a status row shows; null on any other row, and on one this build cannot read. */
export function dispatchReviewNoteOf(body: AgentJournalItemBody): DispatchReviewNote | null {
  const note = 'dispatchReview' in body ? body.dispatchReview : null
  if (typeof note !== 'object' || note === null) {
    return null
  }
  // Written by some build's Orca: every field is read as unknown.
  const read = (from: object, key: string): unknown => Reflect.get(from, key)
  const dispatchId = read(note, 'dispatchId')
  const kind = read(note, 'kind')
  const title = read(note, 'title')
  const at = read(note, 'at')
  const detail = read(note, 'detail')
  const sourceChat = read(note, 'sourceChat')
  const source = typeof sourceChat === 'object' && sourceChat !== null ? sourceChat : null
  const chatId = source ? read(source, 'chatId') : undefined
  if (
    typeof dispatchId !== 'string' ||
    !isNoteKind(kind) ||
    typeof title !== 'string' ||
    typeof at !== 'number'
  ) {
    return null
  }
  return {
    dispatchId,
    kind,
    title,
    at,
    ...(typeof detail === 'string' ? { detail } : {}),
    ...(source && typeof chatId === 'string'
      ? {
          sourceChat: {
            chatId,
            ...(read(source, 'home') ? { home: true as const } : {})
          }
        }
      : {})
  }
}
