export type AcceptanceFailureCode =
  | 'unsupported'
  | 'no_acceptance'
  | 'project_unset'
  | 'project_mismatch'
  | 'invalid'
  | 'stale'
  | 'not_found'
  | 'projects_corrupt'
  | 'cases_unavailable'
  | 'busy'
  | 'start_failed'
  | 'open_failed'

export class AcceptanceError extends Error {
  constructor(
    readonly code: AcceptanceFailureCode,
    message: string
  ) {
    super(message)
    this.name = 'AcceptanceError'
  }
}
