// How the dispatch dialog turns picked entries into messages: one segment per workspace, and segments of the
// same project and bot may be merged into one message; a worker always takes one workspace.
import type { ReviewChecklistEntry } from '../../../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewDispatchArgs,
  ReviewDispatchTarget
} from '../../../../shared/session-relations/review-checklist-board'
import type { ReviewProject } from '../../../../shared/session-relations/review-checklist-projects'
import {
  buildMergedReviewMessage,
  buildReviewDispatchMessages,
  initialReviewDispatchText,
  reviewDispatchBodyMulti,
  type ReviewDispatchContext
} from './orchestration-board-review-dispatch'

/** One workspace's picked entries. */
export type ReviewDispatchSegment = {
  key: string
  context: ReviewDispatchContext
  file: ReviewChecklistFile
  entries: readonly ReviewChecklistEntry[]
  project: ReviewProject
}

/** One `dispatch` call's worth: a lone segment, or segments of one project and bot sent as a single message. */
export type ReviewDispatchUnit = {
  id: string
  segments: ReviewDispatchSegment[]
  botId: string | null
}

export type ReviewSplit = 'merged' | 'each'

/** The group of segments that may share one message. */
export function reviewMergeGroupId(project: ReviewProject, botId: string | null): string {
  return `${project.key}\u0000${botId ?? ''}`
}

/** Segments in order; those of a ticked merge group collapse into the unit of the group's first one. */
export function planReviewDispatchUnits(
  segments: readonly ReviewDispatchSegment[],
  botIdOf: (segment: ReviewDispatchSegment) => string | null,
  merged: ReadonlySet<string>
): ReviewDispatchUnit[] {
  const units: ReviewDispatchUnit[] = []
  const mergedUnits = new Map<string, ReviewDispatchUnit>()
  for (const segment of segments) {
    const botId = botIdOf(segment)
    const group = reviewMergeGroupId(segment.project, botId)
    const existing = merged.has(group) ? mergedUnits.get(group) : undefined
    if (existing) {
      existing.segments.push(segment)
      continue
    }
    const unit: ReviewDispatchUnit = {
      id: merged.has(group) ? `merge:${group}` : segment.key,
      segments: [segment],
      botId
    }
    if (merged.has(group)) {
      mergedUnits.set(group, unit)
    }
    units.push(unit)
  }
  // A group with a single segment has nothing to merge.
  return units.map((unit) =>
    unit.segments.length === 1 ? { ...unit, id: unit.segments[0]!.key } : unit
  )
}

/** Groups with two or more segments, the only ones the person can tick. */
export function mergeableReviewGroups(
  segments: readonly ReviewDispatchSegment[],
  botIdOf: (segment: ReviewDispatchSegment) => string | null
): Map<string, ReviewDispatchSegment[]> {
  const groups = new Map<string, ReviewDispatchSegment[]>()
  for (const segment of segments) {
    const id = reviewMergeGroupId(segment.project, botIdOf(segment))
    groups.set(id, [...(groups.get(id) ?? []), segment])
  }
  for (const [id, list] of groups) {
    if (list.length < 2) {
      groups.delete(id)
    }
  }
  return groups
}

function isMultiple(unit: ReviewDispatchUnit): boolean {
  return unit.segments.length > 1
}

export function initialReviewUnitText(unit: ReviewDispatchUnit, split: ReviewSplit): string {
  if (isMultiple(unit)) {
    return reviewDispatchBodyMulti(
      unit.segments.map(({ context, entries }) => ({ context, entries }))
    )
  }
  const [segment] = unit.segments
  return initialReviewDispatchText(segment!.context, segment!.entries, split)
}

export function reviewUnitEntryCount(unit: ReviewDispatchUnit): number {
  return unit.segments.reduce((sum, segment) => sum + segment.entries.length, 0)
}

export function reviewUnitLabel(unit: ReviewDispatchUnit): string {
  return unit.segments.map((segment) => segment.context.workspaceName).join(' + ')
}

/** The `dispatch` arguments of one unit; a merged one has a single message with `targets`. */
export function buildReviewUnitArgs(
  unit: ReviewDispatchUnit,
  target: ReviewDispatchTarget,
  split: ReviewSplit,
  text: string
): ReviewDispatchArgs {
  const first = unit.segments[0]!
  if (isMultiple(unit)) {
    return {
      workspaceId: first.context.workspaceId,
      checklistId: first.file.id,
      target,
      messages: [
        buildMergedReviewMessage(
          unit.segments.map(({ context, entries, file }) => ({
            context,
            entries,
            checklistId: file.id
          })),
          text
        )
      ]
    }
  }
  return {
    workspaceId: first.context.workspaceId,
    checklistId: first.file.id,
    target,
    messages: buildReviewDispatchMessages(first.context, first.entries, split, text)
  }
}
