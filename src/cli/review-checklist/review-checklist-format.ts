import type {
  ReviewImportResult,
  ReviewListResult,
  ReviewProgressResult,
  ReviewSubmitResult
} from '../../shared/session-relations/review-checklist-results'

/** `（R-0065, R-0066）`, or its first and last when long. */
function idList(ids: readonly string[]): string {
  if (ids.length === 0) {
    return ''
  }
  return ids.length > 6 ? `（${ids[0]} ~ ${ids.at(-1)}）` : `（${ids.join(', ')}）`
}

export function formatReviewSubmit(result: ReviewSubmitResult): string {
  const head = [
    `${result.workspaceName} 第 ${result.revision} 版`,
    result.reviewedAt,
    ...(result.reviewerName ? [`审查方 ${result.reviewerName}`] : []),
    ...(result.dryRun ? ['试算，未写入'] : []),
    ...(result.replaced ? ['替换了当天已有的这一版'] : [])
  ].join(' · ')
  const counts = [
    `沿用 ${result.reused.length} 条`,
    `新增 ${result.added.length} 条${idList(result.added)}`
  ]
  if (result.fixed.length) {
    counts.push(`复审已修 ${result.fixed.length} 条${idList(result.fixed.map((e) => e.id))}`)
  }
  if (result.carried.length) {
    counts.push(`保留上一版未再报告的 ${result.carried.length} 条`)
  }
  if (result.dropped.length) {
    counts.push(`丢弃 ${result.dropped.length} 条${idList(result.dropped)}`)
  }
  const lines = [head, counts.join('  ')]
  if (result.confirm.length) {
    const named = result.confirm.map((entry) => `${entry.id} ${entry.title}`).join('；')
    lines.push(
      `请确认 ${result.confirm.length} 条：上次未处理、本次没报告 → ${named}（仍按未处理保留）`
    )
  }
  return lines.join('\n')
}

export function formatReviewImport(result: ReviewImportResult): string {
  const lines: string[] = []
  const skipped = result.files.filter((file) => file.status === 'already-imported')
  for (const file of result.files) {
    if (file.status === 'imported' && file.result) {
      lines.push(
        `${result.dryRun ? '将导入' : '已导入'} ${file.sourcePath}`,
        ...formatReviewSubmit(file.result)
          .split('\n')
          .map((line) => `  ${line}`)
      )
    } else if (file.status === 'rejected') {
      lines.push(`拒绝 ${file.sourcePath}：${file.reason ?? ''}`)
    }
  }
  if (skipped.length) {
    lines.push(`已导入过，跳过 ${skipped.length} 个文件。`)
  }
  return lines.length ? lines.join('\n') : '没有需要导入的清单文件。'
}

export function formatReviewList(result: ReviewListResult): string {
  if (result.scope === 'all') {
    if (result.workspaces.length === 0) {
      return '没有未处理的审查条目（加 --status all 看全部工作区）。'
    }
    return result.workspaces
      .map(
        (w) =>
          `${w.project.name}  ${w.workspaceName}  第 ${w.revision} 版  ${w.reviewedAt}${w.reviewerName ? `  ${w.reviewerName}` : ''}  未处理 ${w.open} / 共 ${w.total}`
      )
      .join('\n')
  }
  const w = result.workspace
  const head = `${w.project.name} / ${w.workspaceName} 第 ${w.revision} 版 · ${w.reviewedAt}${w.reviewerName ? ` · 审查方 ${w.reviewerName}` : ''}  未处理 ${w.open} / 共 ${w.total}`
  if (result.entries.length === 0) {
    return `${head}\n没有符合条件的条目。`
  }
  const rows = result.entries.map((entry) => {
    const who = entry.handledBy ? `（${entry.handledBy}）` : ''
    const note = entry.note ? `  — ${entry.note}` : ''
    return `${entry.id}  [${entry.stateLabel}${who}]  ${entry.tag}  ${entry.title}${entry.location ? ` — ${entry.location}` : ''}${note}`
  })
  return [head, ...rows].join('\n')
}

export function formatReviewProgress(result: ReviewProgressResult): string {
  const label = result.state === 'done' ? '已处理' : '处理中'
  return `已记录 ${result.ids.length} 条为「${label}」：${result.ids.join(', ')}`
}
