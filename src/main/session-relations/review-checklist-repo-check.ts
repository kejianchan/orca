// The rule that every entry of a submit names the repositories it belongs to, all of them keys of the header's
// commits; an import only checks the entries that carry a `{repo: …}` mark. One refusal lists every problem, so the
// reviewer fixes the whole batch in one go.
import type { ReviewInputEntry } from '../../shared/session-relations/review-checklist-ids'
import { ReviewChecklistError } from './review-checklist-draft'

function labelOf(entry: ReviewInputEntry, index: number, source: 'cli' | 'import'): string {
  const place = source === 'cli' ? `entries[${index}]` : `第 ${index + 1} 条`
  return `${place}${entry.id ? `（${entry.id}）` : ''}「${entry.title}」`
}

export function checkReviewRepos(
  entries: readonly ReviewInputEntry[],
  commits: Record<string, string>,
  source: 'cli' | 'import'
): void {
  const allowed = Object.keys(commits)
  const problems: string[] = []
  entries.forEach((entry, index) => {
    if (entry.repos.length === 0) {
      if (source === 'cli') {
        problems.push(`${labelOf(entry, index, source)}：缺少 repos`)
      }
      return
    }
    const invalid = entry.repos.filter((repo) => !allowed.includes(repo))
    if (invalid.length > 0) {
      problems.push(
        `${labelOf(entry, index, source)}：${source === 'cli' ? 'repos' : '{repo: …}'} 里的 ${invalid
          .map((repo) => `「${repo}」`)
          .join('、')} 不在 commits 里`
      )
    }
  })
  if (problems.length === 0) {
    return
  }
  const where = source === 'cli' ? 'commits' : '文件头部 commits'
  const choices =
    allowed.length > 0
      ? `${where} 里允许的仓库：${allowed.join('、')}。`
      : `${where} 是空的：先在 ${where} 里列出本次审查涉及的仓库（形如 { "erp": "<提交>" }），再给每条条目写 repos。`
  const how =
    source === 'cli'
      ? '每条 entry 都要写 repos，值取自 commits 的键，如 "repos": ["erp-framework"]（跨仓库的条目写多个）。'
      : '条目的仓库标记写成 {repo: 仓库名, 仓库名}，紧跟在 {R-xxxx} 之后，仓库名取自 commits 的键。'
  throw new ReviewChecklistError(
    `审查清单的条目仓库不合格，整批未写入，共 ${problems.length} 条：\n${problems.join('\n')}\n${choices}\n${how}`
  )
}
