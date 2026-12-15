// A stored review revision as the Markdown checklist the reviewer's script used to write
// (`orca review-checklist show --format md`). Ported from `renderChecklist` in render-checklist.mjs; the output reads
// back with `parseReviewChecklist`.
import { REVIEW_NO_LOCATION, type ReviewCheckMark, type ReviewGroupId } from './review-checklist'
import type { ReviewRevisionEntry } from './review-checklist-ids'
import { formatReviewRepoMark } from './review-checklist-repo-mark'

export type ReviewChecklistDocument = {
  workspace: string | null
  workspaceName: string
  reviewedAt: string
  commits: Record<string, string>
  aliases: Record<string, string>
  item: string | number | null
  title: string
  summary: readonly string[]
  notes: readonly string[]
  entries: readonly ReviewRevisionEntry[]
  /** Who re-reviews, for the legend line; defaults to 「审查方」. */
  reviewerName?: string | null
}

const GROUPS: readonly { id: ReviewGroupId; heading: string }[] = [
  { id: 'severe', heading: '严重' },
  { id: 'advice', heading: '建议' },
  { id: 'smell', heading: '坏味道' }
]
const MARK: Record<ReviewCheckMark, string> = { open: ' ', fixed: 'x', wontfix: '~' }

function yamlValue(value: string | number): string {
  const text = String(value)
  return /^[\w./@-]+$/.test(text) ? text : JSON.stringify(text)
}

function entryLines(entry: ReviewRevisionEntry): string[] {
  const where = entry.location ?? REVIEW_NO_LOCATION
  // Only what the reviewer wrote: a guess written out would read back as a claim.
  const repos = formatReviewRepoMark(entry.reposSource === 'explicit' ? entry.repos : [])
  const lines = [
    `- [${MARK[entry.mark]}] [${entry.tag}] {${entry.id}} ${repos}${entry.title} — ${where}`
  ]
  if (entry.body) {
    for (const line of entry.body.split('\n')) {
      lines.push(line.trim() ? `  ${line}` : '')
    }
  }
  return lines
}

export function renderReviewChecklist(doc: ReviewChecklistDocument): string {
  const out = ['---', 'orca-review: 1']
  out.push(`workspace: ${yamlValue(doc.workspace ?? '')}`)
  out.push(`workspaceName: ${yamlValue(doc.workspaceName)}`)
  out.push(`reviewedAt: ${doc.reviewedAt}`)
  const commits = Object.entries(doc.commits)
  if (commits.length) {
    out.push('commits:')
    for (const [repo, commit] of commits) {
      out.push(`  ${repo}: ${yamlValue(commit)}`)
    }
  }
  const aliases = Object.entries(doc.aliases)
  if (aliases.length) {
    out.push('pathAliases:')
    for (const [alias, full] of aliases) {
      out.push(`  ${alias}: ${yamlValue(full)}`)
    }
  }
  if (doc.item) {
    out.push(`item: ${yamlValue(doc.item)}`)
  }
  out.push('---', `# ${doc.title}`, '')
  for (const line of doc.summary) {
    out.push(/^\s*-/.test(line) ? line : `- ${line}`)
  }
  if (aliases.length && !doc.summary.some((line) => line.includes('路径简写'))) {
    const parts = aliases.map(([alias, full]) => `\`${alias}\` 表示 \`${full}\``)
    out.push(`- 路径简写：${parts.join('，')}。`)
  }
  const reviewer = doc.reviewerName?.trim() || '审查方'
  out.push(`- 勾选：\`[ ]\` 未处理；\`[x]\` ${reviewer}复审确认已修；\`[~]\` 主人决定不处理。`, '')
  for (const group of GROUPS) {
    out.push(`## ${group.heading}`, '')
    const list = doc.entries.filter((entry) => entry.group === group.id)
    if (list.length === 0) {
      out.push('（无）', '')
      continue
    }
    let subgroup: string | null = null
    for (const entry of list) {
      if (entry.subgroup && entry.subgroup !== subgroup) {
        out.push(`### ${entry.subgroup}`, '')
      }
      subgroup = entry.subgroup ?? subgroup
      out.push(...entryLines(entry), '')
    }
  }
  if (doc.notes.length) {
    out.push('## 已审未发现问题的部分', '')
    for (const note of doc.notes) {
      out.push(/^\s*-/.test(note) ? note : `- ${note}`)
    }
    out.push('')
  }
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`
}

/** What an older Markdown checklist says besides its entries: its summary bullets and the "nothing found" notes. */
export function reviewChecklistProse(text: string): { summary: string[]; notes: string[] } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let start = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
    start = end === -1 ? 0 : end + 1
  }
  const header: string[] = []
  const notes: string[] = []
  let seenEntry = false
  let section: string | null = null
  for (const line of lines.slice(start)) {
    if (line.startsWith('# ') || line.startsWith('### ')) {
      continue
    }
    if (line.startsWith('## ')) {
      section = line.slice(3).trim()
      continue
    }
    if (/^- \[( |x|X|~)\] \[[^\]]+\]/.test(line)) {
      seenEntry = true
      continue
    }
    if (!seenEntry) {
      header.push(line)
    } else if (section && /未发现问题/.test(section) && line.trim()) {
      notes.push(line)
    }
  }
  const summary = header
    .filter((line) => line.trim().startsWith('-') || /^\s+-/.test(line))
    .filter((line) => !line.includes('路径简写') && !line.includes('勾选：`[ ]`'))
  return { summary, notes }
}
