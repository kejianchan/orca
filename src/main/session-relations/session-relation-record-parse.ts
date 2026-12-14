// Parses `session-relations.json`: a malformed field is dropped, and an unreadable file reads as null.
import {
  isSessionRelationAwaiting,
  type SessionRelation,
  type SessionRelationAcceptance,
  type SessionRelationEnd,
  type SessionRelationFinalState,
  type SessionRelationManualPrevious,
  type SessionRelationManualState
} from '../../shared/session-relations/session-relation-types'
import { normalizeSessionRelationWorkspaceId } from '../../shared/session-relations/session-relation-workspace-id'

function isEnd(value: unknown): value is SessionRelationEnd {
  return (
    typeof value === 'object' &&
    value !== null &&
    'agent' in value &&
    typeof value.agent === 'string' &&
    'sessionId' in value &&
    typeof value.sessionId === 'string'
  )
}

function parseFinalState(value: unknown): SessionRelationFinalState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const status = 'status' in value ? value.status : undefined
  const endedAt = 'endedAt' in value ? value.endedAt : undefined
  if (
    (status !== 'completed' && status !== 'failed' && status !== 'circuit_broken') ||
    typeof endedAt !== 'number'
  ) {
    return undefined
  }
  const failureReason =
    'failureReason' in value && typeof value.failureReason === 'string'
      ? value.failureReason
      : undefined
  const awaiting =
    status === 'completed' && 'awaiting' in value && isSessionRelationAwaiting(value.awaiting)
      ? value.awaiting
      : undefined
  return {
    status,
    endedAt,
    ...(failureReason ? { failureReason } : {}),
    ...(awaiting ? { awaiting } : {})
  }
}

function parseManualPrevious(value: unknown): SessionRelationManualPrevious | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const status = 'status' in value ? value.status : undefined
  if (
    status !== 'completed' &&
    status !== 'failed' &&
    status !== 'circuit_broken' &&
    status !== 'archived'
  ) {
    return undefined
  }
  const failureReason =
    'failureReason' in value && typeof value.failureReason === 'string'
      ? value.failureReason
      : undefined
  const awaiting =
    status === 'completed' && 'awaiting' in value && isSessionRelationAwaiting(value.awaiting)
      ? value.awaiting
      : undefined
  return {
    status,
    ...(failureReason ? { failureReason } : {}),
    ...(awaiting ? { awaiting } : {})
  }
}

function parseManualState(value: unknown): SessionRelationManualState | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const markedAt = 'markedAt' in value ? value.markedAt : undefined
  const previous = 'previous' in value ? parseManualPrevious(value.previous) : undefined
  if (
    !('status' in value) ||
    value.status !== 'completed' ||
    typeof markedAt !== 'number' ||
    !previous
  ) {
    return undefined
  }
  return { status: 'completed', markedAt, source: 'board', previous }
}

function parseAcceptance(value: unknown): SessionRelationAcceptance | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const kind = 'kind' in value ? value.kind : undefined
  const awaiting = 'awaiting' in value ? value.awaiting : undefined
  const at = 'at' in value ? value.at : undefined
  const by = 'by' in value ? value.by : undefined
  const source = 'source' in value ? value.source : undefined
  if (
    (kind !== 'accepted' && kind !== 'answered') ||
    !isSessionRelationAwaiting(awaiting) ||
    typeof at !== 'number' ||
    typeof by !== 'string' ||
    (source !== 'cli' && source !== 'board')
  ) {
    return undefined
  }
  const note = 'note' in value && typeof value.note === 'string' ? value.note : undefined
  return { kind, awaiting, at, by, ...(note ? { note } : {}), source }
}

export function parseRelations(text: string): SessionRelation[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('relations' in parsed) ||
    !Array.isArray(parsed.relations)
  ) {
    return null
  }
  const relations: SessionRelation[] = []
  for (const entry of parsed.relations) {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      'parent' in entry &&
      isEnd(entry.parent) &&
      'child' in entry &&
      isEnd(entry.child) &&
      'dispatchId' in entry &&
      typeof entry.dispatchId === 'string' &&
      'recordedAt' in entry &&
      typeof entry.recordedAt === 'number'
    ) {
      // Files written before final states existed have no such field; they read as they always did.
      const finalState = 'finalState' in entry ? parseFinalState(entry.finalState) : undefined
      const manualState = 'manualState' in entry ? parseManualState(entry.manualState) : undefined
      const acceptance = 'acceptance' in entry ? parseAcceptance(entry.acceptance) : undefined
      // Files written before the hand-over was kept have no such field; they read as they always did.
      const followUpDispatchId =
        'followUpDispatchId' in entry && typeof entry.followUpDispatchId === 'string'
          ? entry.followUpDispatchId
          : undefined
      // Only a record that names its coordinator chat keeps that chat's workspace.
      const parentOrcaSessionId =
        'parentOrcaSessionId' in entry && typeof entry.parentOrcaSessionId === 'string'
          ? entry.parentOrcaSessionId
          : undefined
      const parentWorkspaceId =
        parentOrcaSessionId &&
        'parentWorkspaceId' in entry &&
        typeof entry.parentWorkspaceId === 'string'
          ? entry.parentWorkspaceId
          : undefined
      // Files written before the worker's workspace was kept have no such field; the board places it by directory.
      const childWorkspaceId =
        'childWorkspaceId' in entry && typeof entry.childWorkspaceId === 'string'
          ? normalizeSessionRelationWorkspaceId(entry.childWorkspaceId)
          : null
      const childHostId =
        'childHostId' in entry && typeof entry.childHostId === 'string' && entry.childHostId
          ? entry.childHostId
          : undefined
      relations.push({
        parent: entry.parent,
        child: entry.child,
        dispatchId: entry.dispatchId,
        recordedAt: entry.recordedAt,
        ...(parentOrcaSessionId ? { parentOrcaSessionId } : {}),
        ...(parentWorkspaceId ? { parentWorkspaceId } : {}),
        ...(childWorkspaceId ? { childWorkspaceId } : {}),
        ...(childHostId ? { childHostId } : {}),
        ...(finalState ? { finalState } : {}),
        ...(manualState ? { manualState } : {}),
        ...(acceptance ? { acceptance } : {}),
        ...(followUpDispatchId ? { followUpDispatchId } : {})
      })
    }
  }
  return relations
}
