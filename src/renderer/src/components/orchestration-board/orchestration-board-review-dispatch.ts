// The message a review checklist dispatch sends, and which bot it goes to by default.
import type { ReviewChecklistEntry } from '../../../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewEntryRef
} from '../../../../shared/session-relations/review-checklist-board'
import { reviewEntryRef } from './orchestration-board-review-checklist'

/** Which bot looks after a workspace, by the project directory it lies in; the person can pick another. */
const PROJECT_BOTS: readonly { segment: string; botName: string }[] = [
  { segment: '/workspace/startthing/', botName: 'Starting Bot' },
  { segment: '/workspace/chen/', botName: 'Chen' }
]

export function defaultReviewBotName(workspacePath: string | null): string | null {
  if (!workspacePath) {
    return null
  }
  const path = `${workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')}/`
  return PROJECT_BOTS.find(({ segment }) => path.includes(segment))?.botName ?? null
}

/** A bot that only reviews and never changes code: the reviewer itself, or one whose specialty says so. */
export function isReviewOnlyBot(bot: { name: string; specialty?: string | null }): boolean {
  if (bot.name === '严谨哥') {
    return true
  }
  const specialty = bot.specialty ?? ''
  return /审查|review/i.test(specialty) && !/实施|开发|worker|implement/i.test(specialty)
}

function levelCounts(entries: readonly ReviewChecklistEntry[]): string {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    const label = entry.level === 'smell' ? '坏味道' : (entry.level ?? '其他')
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts].map(([label, count]) => `${label}×${count}`).join(', ')
}

export function reviewDispatchSubject(
  workspaceName: string,
  entries: readonly ReviewChecklistEntry[]
): string {
  return `修复 ${workspaceName} 审查清单 ${entries.length} 项（${levelCounts(entries)}）`
}

function indent(text: string, by: string): string {
  return text
    .split('\n')
    .map((line) => (line.trim() ? `${by}${line}` : ''))
    .join('\n')
}

export function reviewEntryBlock(entry: ReviewChecklistEntry, index: number): string {
  const id = entry.id ? `{${entry.id}} ` : ''
  const where = entry.location ? ` — ${entry.location}` : ''
  const head = `${index + 1}. ${id}[${entry.tag}] ${entry.title}${where}`
  return entry.body ? `${head}\n${indent(entry.body, '   ')}` : head
}

/** Placeholder the per-entry template replaces with one entry. */
export const REVIEW_ENTRIES_PLACEHOLDER = '{{条目}}'

export type ReviewDispatchContext = {
  file: ReviewChecklistFile
  workspaceName: string
  workspaceId: string
}

function commitsText(commits: Record<string, string>): string {
  const list = Object.entries(commits).map(([repo, commit]) => `${repo} ${commit}`)
  return list.length ? `，提交 ${list.join(' / ')}` : ''
}

/**
 * The message body around the entries: where they come from, the path aliases, and what the receiver must do —
 * propose a plan to the owner first, link the checklist on its item naming the ids it handled, and leave the
 * checklist file alone.
 */
export function reviewDispatchBody(context: ReviewDispatchContext, entriesText: string): string {
  const { file, workspaceName, workspaceId } = context
  const { checklist } = file
  const reviewed = checklist.reviewedAt ? `审查于 ${checklist.reviewedAt}` : '审查日期未注明'
  const lines = [
    `来源：严谨哥审查清单 ${file.displayPath}（${reviewed}${commitsText(checklist.commits)}）`,
    `工作区：${workspaceName}（${workspaceId}）`
  ]
  if (checklist.aliases.length) {
    lines.push(
      `路径简写：${checklist.aliases.map(({ alias, expansion }) => `${alias} = ${expansion}`).join('；')}`
    )
  }
  lines.push(
    '',
    '待处理条目：',
    entriesText,
    '',
    '要求：',
    '- 先出方案给主人确认，确认后再实施（按 dev-workflow 走）。',
    '- 「待确认」类条目先查证，必要时向主人提问，不要直接改。',
    `- 完成后在你的 Item 上 link 清单文件（orca bot item link <n> --file ${file.displayPath}），并在 comment 里写明处理了哪些 R 编号（如 R-0001、R-0003）及提交号。`
  )
  if (checklist.format === 'legacy') {
    lines.push('- 这份清单是旧格式，条目没有 R 编号；comment 里请用条目标题说明处理了哪些。')
  }
  lines.push('- 不要修改清单文件本身，复审由严谨哥负责。')
  return lines.join('\n')
}

/** One message per dispatch: all entries together, or the per-entry template filled with each one. */
export function buildReviewDispatchMessages(
  context: ReviewDispatchContext,
  entries: readonly ReviewChecklistEntry[],
  split: 'merged' | 'each',
  text: string
): { subject: string; body: string; entries: ReviewEntryRef[] }[] {
  if (split === 'merged') {
    return [
      {
        subject: reviewDispatchSubject(context.workspaceName, entries),
        body: text,
        entries: entries.map(reviewEntryRef)
      }
    ]
  }
  return entries.map((entry) => ({
    subject: reviewDispatchSubject(context.workspaceName, [entry]),
    body: text.includes(REVIEW_ENTRIES_PLACEHOLDER)
      ? text.replace(REVIEW_ENTRIES_PLACEHOLDER, reviewEntryBlock(entry, 0))
      : `${text}\n\n${reviewEntryBlock(entry, 0)}`,
    entries: [reviewEntryRef(entry)]
  }))
}

/** The editable text the dialog starts from: the whole message, or the template with the entry placeholder. */
export function initialReviewDispatchText(
  context: ReviewDispatchContext,
  entries: readonly ReviewChecklistEntry[],
  split: 'merged' | 'each'
): string {
  return reviewDispatchBody(
    context,
    split === 'merged'
      ? entries.map((entry, index) => reviewEntryBlock(entry, index)).join('\n')
      : REVIEW_ENTRIES_PLACEHOLDER
  )
}
