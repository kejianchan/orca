// The absolute report path of one recorded dispatch, placing the worker by its record, else by its live rows.
import type { SessionRelation } from '../../shared/session-relations/session-relation-types'
import { absoluteReportPath } from './report-path'
import { sessionRelationChatWorkspace } from './session-relation-chat-workspace'
import { readWorkerPlaces, workerPlaceWorkspace } from './session-relation-child-workspace-backfill'
import type { DbHandle } from './session-relation-dispatch-rows'

export function workerReportPath(
  db: DbHandle,
  relation: Pick<SessionRelation, 'dispatchId' | 'childWorkspaceId'>,
  reportPath: string | null | undefined
): string | null {
  const absolute = absoluteReportPath(reportPath, relation.childWorkspaceId)
  if (absolute || !reportPath || relation.childWorkspaceId) {
    return absolute
  }
  try {
    const place = readWorkerPlaces(db, [relation.dispatchId]).get(relation.dispatchId)
    return absoluteReportPath(reportPath, workerPlaceWorkspace(place, sessionRelationChatWorkspace))
  } catch (error) {
    console.warn('[session-relations] could not place a report:', error)
    return null
  }
}
