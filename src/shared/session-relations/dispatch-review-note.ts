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
  const { dispatchId, kind, title, at, detail, sourceChat } = note as Partial<DispatchReviewNote>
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
    ...(typeof sourceChat?.chatId === 'string'
      ? {
          sourceChat: {
            chatId: sourceChat.chatId,
            ...(sourceChat.home ? { home: true as const } : {})
          }
        }
      : {})
  }
}
