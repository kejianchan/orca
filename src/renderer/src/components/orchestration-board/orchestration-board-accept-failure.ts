import { translate } from '@/i18n/i18n'
import type { SessionRelationAcceptBlock } from '../../../../shared/session-relations/session-relation-types'

export function acceptFailureMessage(reason: SessionRelationAcceptBlock): string {
  switch (reason) {
    case 'pending':
    case 'running':
    case 'question':
      return translate(
        'orchestrationBoard.accept.toast.notSettled',
        'This dispatch is still open, so there is nothing to accept yet.'
      )
    case 'not_awaiting':
    case 'failed':
      return translate(
        'orchestrationBoard.accept.toast.notAwaiting',
        'This dispatch does not wait on review or a reply, so it cannot be accepted.'
      )
    case 'remote':
      return translate(
        'orchestrationBoard.accept.toast.remote',
        'This dispatch runs on a paired server; accepting it is not supported yet.'
      )
    case 'unknown':
      return translate(
        'orchestrationBoard.manual.toast.unknown',
        'This dispatch record could not be found.'
      )
  }
}
