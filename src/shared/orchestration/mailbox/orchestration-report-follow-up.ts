import { quotePosixDoubleQuotedUnlessPlain } from '../../shell/launch/shell-argument-quoting'

/** What to do with mail `reply` would refuse: a finished worker's report, or a bot's mail sent to someone
 *  else; or, for status a bot got from another or a bot's answer to a request, that no reply is due.
 *  The runtime decides, every renderer prints it. */
export type ReportFollowUpAction =
  // `active`: the report's task already has a follow-up running, which the send steers.
  | { kind: 'send'; dispatchId: string; active: boolean }
  | { kind: 'worker_start_on'; server: string }
  | { kind: 'worker_start' }
  // New mail to the sender: `chat` names the bot chat that sent it, when `to` is `bot:<name>`.
  | { kind: 'mail_sender'; to: string; chat?: string }
  // `answer`: the message id of a bot's answer to a request; optional so an older CLI still reads it.
  | { kind: 'information'; answer?: string }

type FollowUpCommandAction = Exclude<ReportFollowUpAction, { kind: 'information' }>

export function formatReportFollowUpCommand(action: FollowUpCommandAction, cli = 'orca'): string {
  switch (action.kind) {
    case 'send':
      return `${cli} orchestration send --to dispatch:${action.dispatchId} --subject '...' --body '...'`
    case 'worker_start_on':
      return `${cli} orchestration worker-start --on ${quotePosixDoubleQuotedUnlessPlain(action.server)} --spec '...'`
    case 'worker_start':
      return `${cli} orchestration worker-start --spec '...'`
    case 'mail_sender':
      // Mail to a bot's chat is a request, so it names one of the request types.
      return action.chat
        ? `${cli} orchestration send --to ${quotePosixDoubleQuotedUnlessPlain(action.to)} --chat ${action.chat} --type question --subject '...' --body '...'`
        : `${cli} orchestration send --to ${quotePosixDoubleQuotedUnlessPlain(action.to)} --subject '...' --body '...'`
  }
}

/** The action line every view prints under a finished task's report, and the refusal repeats. */
export function formatReportFollowUpLine(action: ReportFollowUpAction, cli = 'orca'): string {
  if (action.kind === 'information') {
    return action.answer
      ? `This answers your request, so don't acknowledge it; reply to ${action.answer} only if it asks you something`
      : 'For your information: there is nothing to answer'
  }
  const command = formatReportFollowUpCommand(action, cli)
  switch (action.kind) {
    case 'send':
      return action.active
        ? `Its follow-up ${action.dispatchId} is running; to message it: ${command}`
        : `To give this worker more work: ${command}`
    case 'worker_start_on':
      return `To start more work on ${action.server}: ${command}`
    case 'worker_start':
      return `To start a new worker: ${command}`
    case 'mail_sender':
      return `To answer its sender: ${command}`
  }
}

export function formatReportFollowUpNext(action: ReportFollowUpAction): string {
  return `${formatReportFollowUpLine(action)}.`
}

/** What a finished Dispatch's report declared it still waits on, as `worker_done --awaiting` set it. */
export type FinishedDispatchAwaiting = 'review' | 'reply'

export function formatAcceptCommand(dispatchId: string, cli = 'orca'): string {
  return `${cli} orchestration accept --dispatch ${dispatchId}`
}

/** The step that records the user's acceptance (or answer) of a finished Dispatch without waking its worker. */
export function formatAcceptNext(
  dispatchId: string,
  awaiting: FinishedDispatchAwaiting,
  cli = 'orca'
): string {
  const what =
    awaiting === 'review'
      ? 'To record that the user accepted the result'
      : 'To record that the user answered it'
  return `${what} without waking the worker: ${formatAcceptCommand(dispatchId, cli)} [--note '...'].`
}

export function formatFinishedReportReplyRefusal(
  reportDispatchId: string,
  action: ReportFollowUpAction,
  awaiting?: FinishedDispatchAwaiting
): string {
  const last = awaiting
    ? formatAcceptNext(reportDispatchId, awaiting)
    : 'To just acknowledge the report, do nothing.'
  return `The task behind this report (Dispatch ${reportDispatchId}) finished, so a reply would never reach its worker; nothing was sent. ${formatReportFollowUpNext(action)} ${last}`
}

/** A coordinator's reply to a question its worker asked before the Dispatch finished, which closed the question. */
export function formatClosedQuestionReplyRefusal(
  questionId: string,
  dispatchId: string,
  action: ReportFollowUpAction | undefined,
  awaiting?: FinishedDispatchAwaiting
): string {
  const waits = awaiting ? ` (its report waits on the user's ${awaiting})` : ''
  const steps = [
    action ? formatReportFollowUpNext(action) : undefined,
    awaiting ? formatAcceptNext(dispatchId, awaiting) : undefined
  ].filter((step) => step !== undefined)
  return `Question ${questionId} was closed when Dispatch ${dispatchId} finished${waits}, so a reply would never reach its worker; nothing was sent.${steps.length > 0 ? ` ${steps.join(' ')}` : ''}`
}

export function formatFinishedSenderReplyRefusal(
  senderDispatchId: string,
  action: ReportFollowUpAction
): string {
  return `The worker that sent this message (Dispatch ${senderDispatchId}) has ended and its terminal is gone, so a reply would never reach it; nothing was sent. ${formatReportFollowUpNext(action)}`
}

export function formatNotYoursReplyRefusal(action: ReportFollowUpAction | undefined): string {
  return `That message wasn't sent to you, so a reply to it was refused and nothing was sent.${action ? ` ${formatReportFollowUpNext(action)}` : ''}`
}
