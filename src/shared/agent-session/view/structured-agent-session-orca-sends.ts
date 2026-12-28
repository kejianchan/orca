/** Message origins Orca writes itself, whose queued cards a person never edits or steers. */
export const ORCA_SENDS = new Set<unknown>([
  'bot-created',
  'card-answer',
  'took-over',
  'automation-run',
  'review-reminder'
])
