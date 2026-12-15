// Only warning-level informational frames belong on the chat timeline.

import {
  hookOutcomeRowBody,
  type AgentSessionHookOutcome
} from '../../../../shared/agent-session/journal/agent-session-hook-outcome'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../../shared/agent-session/journal/agent-session-turn-notice'
import type { AgentJournalStatusItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { claudeRecord, claudeText } from './claude-structured-item-translation'

export const CLAUDE_INFORMATIONAL_FRAME_KIND = 'message:system:informational'

// no_verdict is the CLI ending a prompt, so it uses the warning text instead of a hook outcome.
const STRUCTURED_OUTCOMES = new Map<unknown, AgentSessionHookOutcome>([
  ['blocked_by_hook', 'blocked'],
  ['dropped_by_hook', 'blocked'],
  ['not_passed_on', 'blocked'],
  ['stopped_by_hook', 'stopped']
])
// Older CLIs report hook outcomes as sentences followed by a prompt copy.
const SENTENCE_OUTCOMES: [RegExp, AgentSessionHookOutcome][] = [
  [/^\S+ operation blocked by hook:\s*/, 'blocked'],
  [/^Operation stopped by hook:?\s*/, 'stopped']
]

// The id prefix and subject Orca's own hook-block notices carry (hook-block-notice.ts).
const OWN_NOTICE_MARKS = ['msg_hookblock_', 'Input blocked by hook']

/** Only the notice's kind, its task id, and whether it quotes Orca's own notice are kept, never the prompt copy. */
function blockClueOf(text: string) {
  const original = /\n+Original prompt:\s*([\s\S]*)/.exec(text)?.[1]
  if (original === undefined) {
    return undefined
  }
  const noticeCopy = OWN_NOTICE_MARKS.some((mark) => original.includes(mark))
  const copy = /^<task-notification>([\s\S]*)/.exec(original)
  const taskId = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(copy?.[1] ?? '')?.[1]
  if (!copy && !noticeCopy) {
    return undefined
  }
  return {
    ...(copy ? { taskNotification: taskId ? { taskId } : {} } : {}),
    ...(noticeCopy ? { noticeCopy: true as const } : {})
  }
}

function hookOutcomeOf(message: Record<string, unknown>, text: string) {
  const structured = claudeRecord(message.prompt_submit_outcome)
  const outcome = STRUCTURED_OUTCOMES.get(structured?.kind)
  if (outcome) {
    return hookOutcomeRowBody(outcome, [claudeText(structured?.reason) ?? ''], blockClueOf(text))
  }
  const sentence = SENTENCE_OUTCOMES.find(([prefix]) => prefix.test(text))
  if (!sentence) {
    return null
  }
  // Remove the prompt copy before extracting a possibly empty reason.
  const [sentenceText = ''] = text.split(/\n+Original prompt:/)
  const reason = sentenceText.replace(sentence[0], '').replace(/^\[[^\]\n]+\]: /, '')
  return hookOutcomeRowBody(sentence[1], [reason], blockClueOf(text))
}

export function claudeInformationalRowBody(
  message: Record<string, unknown>
): AgentJournalStatusItem | null {
  const text = message.level === 'warning' ? claudeText(message.content)?.trim() : null
  if (!text) {
    return null
  }
  const halts = message.prevent_continuation === true
  return (
    (halts ? hookOutcomeOf(message, text) : null) ?? {
      kind: 'status',
      tone: 'warning',
      text,
      ...(halts ? { presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION } : {})
    }
  )
}
