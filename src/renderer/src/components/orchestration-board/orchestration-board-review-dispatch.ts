// The message a review checklist dispatch sends; the default bot comes from the shared project rule.
import type { ReviewChecklistEntry } from '../../../../shared/session-relations/review-checklist'
import type {
  ReviewChecklistFile,
  ReviewDispatchMessage,
  ReviewEntryRef
} from '../../../../shared/session-relations/review-checklist-board'
import { replaceHomePrefix } from '../../../../shared/session-relations/review-checklist-home-path'
import { reviewEntryRef } from './orchestration-board-review-checklist'

/** Writes the home directory as `~` so the owner's user name never reaches the receiver; no home, no change. */
export function tildeHome(text: string, homeDir: string | undefined): string {
  return homeDir ? replaceHomePrefix(text, homeDir) : text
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

/** Placeholder the per-entry template replaces with that entry's R number. */
export const REVIEW_IDS_PLACEHOLDER = '{{编号}}'

function reviewIdsText(entries: readonly ReviewChecklistEntry[]): string {
  const ids = entries.flatMap((entry) => (entry.id ? [entry.id] : []))
  return ids.length ? ids.join(' ') : '<R 编号...>'
}

export type ReviewDispatchContext = {
  file: ReviewChecklistFile
  workspaceName: string
  workspaceId: string
  /** The home directory to write as `~` in the text; the ids the dispatch carries stay real. */
  homeDir?: string
}

function commitsText(commits: Record<string, string>): string {
  const list = Object.entries(commits).map(([repo, commit]) => `${repo} ${commit}`)
  return list.length ? `，提交 ${list.join(' / ')}` : ''
}

function reviewerText(file: ReviewChecklistFile): string {
  return file.reviewer.botName ?? '终端会话'
}

function sourceLines(context: ReviewDispatchContext): string[] {
  const { file, workspaceName, workspaceId } = context
  const { checklist } = file
  const reviewed = checklist.reviewedAt ? `审查于 ${checklist.reviewedAt}` : '审查日期未注明'
  const lines = [
    `来源：${reviewerText(file)} 审查清单第 ${file.revision} 版（${reviewed}${commitsText(checklist.commits)}）`,
    `工作区：${workspaceName}（${workspaceId}）`
  ]
  if (checklist.aliases.length) {
    lines.push(
      `路径简写：${checklist.aliases.map(({ alias, expansion }) => `${alias} = ${expansion}`).join('；')}`
    )
  }
  return lines
}

function progressLines(context: ReviewDispatchContext, idsText: string): string[] {
  const { workspaceId } = context
  return [
    `- 开始处理时运行：orca review-checklist progress ${idsText} --workspace id:${workspaceId} --state working`,
    `- 提交后运行：orca review-checklist progress ${idsText} --workspace id:${workspaceId} --state done --note "<提交号>"`
  ]
}

/**
 * The message body around the entries: where they come from, the path aliases, and what the receiver must do —
 * propose a plan to the owner first, report progress with the command, and leave the checklist alone.
 */
export function reviewDispatchBody(
  context: ReviewDispatchContext,
  entriesText: string,
  idsText: string
): string {
  return tildeHome(
    [
      ...sourceLines(context),
      '',
      '待处理条目：',
      entriesText,
      '',
      '要求：',
      '- 先出方案给主人确认，确认后再实施（按 dev-workflow 走）。',
      '- 「待确认」类条目先查证，必要时向主人提问，不要直接改。',
      ...progressLines(context, idsText),
      `- 不要修改清单，复审由${reviewerText(context.file)}负责。`
    ].join('\n'),
    context.homeDir
  )
}

export type ReviewDispatchPart = {
  context: ReviewDispatchContext
  entries: readonly ReviewChecklistEntry[]
}

/** One message for several workspaces: a section per workspace, then the shared requirements. */
export function reviewDispatchBodyMulti(parts: readonly ReviewDispatchPart[]): string {
  const sections = parts.flatMap(({ context, entries }, index) => [
    `## ${index + 1}. ${context.workspaceName}`,
    ...sourceLines(context),
    '待处理条目：',
    entries.map((entry, i) => reviewEntryBlock(entry, i)).join('\n'),
    ...progressLines(context, reviewIdsText(entries)),
    ''
  ])
  const reviewers = [...new Set(parts.map(({ context }) => reviewerText(context.file)))].join('、')
  return tildeHome(
    [
      `以下 ${parts.length} 个工作区的审查条目一并派发，按工作区分节：`,
      '',
      ...sections,
      '要求：',
      '- 先出方案给主人确认，确认后再实施（按 dev-workflow 走）。',
      '- 「待确认」类条目先查证，必要时向主人提问，不要直接改。',
      '- 各工作区的进度命令见各节，按所在工作区回报。',
      `- 不要修改清单，复审由${reviewers}负责。`
    ].join('\n'),
    parts[0]?.context.homeDir
  )
}

export function reviewDispatchSubjectMulti(
  names: readonly string[],
  entries: readonly ReviewChecklistEntry[]
): string {
  return `修复 ${names.join('、')} 审查清单 ${entries.length} 项（${levelCounts(entries)}）`
}

/** A merged multi-workspace message: every segment's entries recorded against its own workspace. */
export function buildMergedReviewMessage(
  parts: readonly (ReviewDispatchPart & { checklistId: string })[],
  text: string
): ReviewDispatchMessage {
  const all = parts.flatMap((part) => part.entries)
  const targets = parts.map((part) => ({
    workspaceId: part.context.workspaceId,
    checklistId: part.checklistId,
    entries: part.entries.map(reviewEntryRef)
  }))
  return {
    subject: tildeHome(
      reviewDispatchSubjectMulti(
        parts.map((part) => part.context.workspaceName),
        all
      ),
      parts[0]?.context.homeDir
    ),
    body: text,
    entries: all.map(reviewEntryRef),
    targets
  }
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
        subject: tildeHome(reviewDispatchSubject(context.workspaceName, entries), context.homeDir),
        body: text,
        entries: entries.map(reviewEntryRef)
      }
    ]
  }
  return entries.map((entry) => {
    const block = reviewEntryBlock(entry, 0)
    const ids = reviewIdsText([entry])
    const withIds = text.split(REVIEW_IDS_PLACEHOLDER).join(ids)
    return {
      subject: tildeHome(reviewDispatchSubject(context.workspaceName, [entry]), context.homeDir),
      body: tildeHome(
        withIds.includes(REVIEW_ENTRIES_PLACEHOLDER)
          ? withIds.replace(REVIEW_ENTRIES_PLACEHOLDER, () => block)
          : `${withIds}\n\n${block}`,
        context.homeDir
      ),
      entries: [reviewEntryRef(entry)]
    }
  })
}

/** The editable text the dialog starts from: the whole message, or the template with the entry placeholder. */
export function initialReviewDispatchText(
  context: ReviewDispatchContext,
  entries: readonly ReviewChecklistEntry[],
  split: 'merged' | 'each'
): string {
  return split === 'merged'
    ? reviewDispatchBody(
        context,
        entries.map((entry, index) => reviewEntryBlock(entry, index)).join('\n'),
        reviewIdsText(entries)
      )
    : reviewDispatchBody(context, REVIEW_ENTRIES_PLACEHOLDER, REVIEW_IDS_PLACEHOLDER)
}
