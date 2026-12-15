// What a reviewer hands in, as a draft to merge: the `orca review-checklist submit` JSON, or an older Markdown
// checklist being imported.
import { parseReviewChecklist } from '../../shared/session-relations/review-checklist'
import {
  normalizeReviewInputEntry,
  type ReviewInputEntry
} from '../../shared/session-relations/review-checklist-ids'
import { reviewChecklistProse } from '../../shared/session-relations/review-checklist-render'

/** A refusal whose message tells the caller what to change. */
export class ReviewChecklistError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** A review before it is merged: what the reviewer's JSON or an older Markdown file says. */
export type ReviewDraft = {
  reviewedAt: string
  workspaceName: string
  item: string | null
  title: string
  summary: string[]
  notes: string[]
  commits: Record<string, string>
  pathAliases: Record<string, string>
  entries: ReviewInputEntry[]
}

export function localDateOf(now: number): string {
  const date = new Date(now)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldOf(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

function stringMap(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, text]) =>
      typeof text === 'string' || typeof text === 'number' ? [[key, String(text)]] : []
    )
  )
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((line) => String(line)) : []
}

/** The reviewer's JSON, in the shape the script took; refuses what the board must not accept from a reviewer. */
export function reviewDraftFromJson(
  review: Record<string, unknown>,
  fallbackName: string | null,
  now: number
): ReviewDraft {
  const reviewedAt = typeof review.reviewedAt === 'string' ? review.reviewedAt : localDateOf(now)
  if (!DATE.test(reviewedAt)) {
    throw new ReviewChecklistError(`reviewedAt 要写成 YYYY-MM-DD，收到的是「${reviewedAt}」。`)
  }
  const workspaceName =
    (typeof review.workspaceName === 'string' && review.workspaceName.trim()) || fallbackName
  if (!workspaceName) {
    throw new ReviewChecklistError(
      '不知道这份清单属于哪个工作区：JSON 里写 workspace（看板里的工作区 key）或 workspaceName，或用 --workspace 指定。'
    )
  }
  const rawEntries = review.entries ?? []
  if (!Array.isArray(rawEntries)) {
    throw new ReviewChecklistError('entries 必须是数组。')
  }
  const entries = rawEntries.map((raw, index) => {
    const tag = fieldOf(raw, 'tag')
    if (typeof tag !== 'string' || !tag.trim()) {
      throw new ReviewChecklistError(
        `entries[${index}] 缺少 tag，要写成 "P1"、"P2" 或 "坏味道·重复代码" 这样的级别。`
      )
    }
    if (fieldOf(raw, 'status') === 'wontfix') {
      throw new ReviewChecklistError(
        `entries[${index}] 写了 status: "wontfix"。「不处理」只能由主人在看板上标，审查方只能给 "fixed"（复审确认已修）或 "open"，或不写 status。`
      )
    }
    return normalizeReviewInputEntry(raw, index)
  })
  return {
    reviewedAt,
    workspaceName,
    item: review.item ? String(review.item) : null,
    title:
      typeof review.title === 'string' && review.title
        ? review.title
        : `${workspaceName} 对抗性审查 TODO（${reviewedAt}）`,
    summary: stringList(review.summary),
    notes: stringList(review.reviewedOk),
    commits: stringMap(review.commits),
    pathAliases: stringMap(review.pathAliases),
    entries
  }
}

/** An older Markdown checklist as a draft: its marks stand as the reviewer's statuses, ids as written. */
export function reviewDraftFromMarkdown(
  text: string,
  filePath: string
): { draft: ReviewDraft; workspaceKey: string | null } {
  const checklist = parseReviewChecklist(text, filePath)
  if (!checklist.reviewedAt) {
    throw new ReviewChecklistError(
      '文件里没有 reviewedAt，路径里也没有 YYYY-MM-DD 日期目录，无法确定这是哪天的审查。'
    )
  }
  const { summary, notes } = reviewChecklistProse(text)
  const draft: ReviewDraft = {
    reviewedAt: checklist.reviewedAt,
    workspaceName: checklist.workspaceName,
    item: null,
    title: checklist.title || `${checklist.workspaceName} 对抗性审查 TODO`,
    summary,
    notes,
    commits: checklist.commits,
    pathAliases: Object.fromEntries(checklist.aliases.map((a) => [a.alias, a.expansion])),
    entries: checklist.entries.map((entry) => ({
      id: entry.id,
      tag: entry.tag,
      group: entry.group,
      subgroup: entry.subgroup,
      title: entry.title,
      location: entry.location,
      body: entry.body,
      status: entry.mark,
      fingerprint: entry.fingerprint,
      repos: entry.repos,
      reposSource: entry.reposSource
    }))
  }
  return { draft, workspaceKey: checklist.workspace }
}
