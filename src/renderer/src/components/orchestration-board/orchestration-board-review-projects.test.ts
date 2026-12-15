import { describe, expect, it } from 'vitest'
import type { ReviewChecklistFile } from '../../../../shared/session-relations/review-checklist-board'
import type { ReviewChecklistEntry } from '../../../../shared/session-relations/review-checklist'
import type { ReviewProjectSources } from '../../../../shared/session-relations/review-checklist-projects'
import type { BoardReviewEntry } from './orchestration-board-review-checklist'
import {
  buildReviewUnitArgs,
  mergeableReviewGroups,
  planReviewDispatchUnits,
  reviewMergeGroupId,
  type ReviewDispatchSegment
} from './orchestration-board-review-dispatch-plan'
import {
  collectReviewPicks,
  groupReviewByRepo,
  reviewCheckableIds,
  reviewCheckState,
  reviewSelectionId,
  visibleReviewEntries,
  type ReviewViewWorkspace
} from './orchestration-board-review-projects'

const sources: ReviewProjectSources = {
  repos: [
    { id: 'parent', path: '/work/acme', displayName: 'Acme' },
    { id: 'child-a', path: '/work/acme/alpha', displayName: 'alpha' },
    { id: 'child-b', path: '/work/acme/beta', displayName: 'beta' },
    { id: 'solo', path: '/work/solo', displayName: 'Solo' }
  ],
  groups: [],
  folders: []
}

function checklistFile(id: string): ReviewChecklistFile {
  return {
    id,
    workspaceKey: '',
    revision: 1,
    createdAt: 0,
    reviewer: { botId: null, botName: null, sessionId: null },
    source: 'cli',
    sourcePath: null,
    checklist: {
      format: 'v1',
      workspace: null,
      workspaceName: '',
      reviewedAt: null,
      commits: {},
      title: '',
      aliases: [],
      entries: []
    },
    carried: [],
    progress: []
  }
}

function checklistEntry(key: string): ReviewChecklistEntry {
  return {
    id: key,
    key,
    fingerprint: key,
    mark: 'open',
    tag: 'P1',
    level: 'P1',
    group: 'severe',
    subgroup: null,
    title: `title ${key}`,
    location: null,
    locations: [],
    body: '',
    repos: [],
    reposSource: null
  }
}

function item(
  key: string,
  state: BoardReviewEntry['state'],
  wontfixBy: BoardReviewEntry['wontfixBy'] = null
): BoardReviewEntry {
  return {
    entry: checklistEntry(key),
    state,
    record: null,
    progress: null,
    wontfixBy
  }
}

function workspace(repoId: string, name: string, entries: BoardReviewEntry[]): ReviewViewWorkspace {
  const path = sources.repos.find((repo) => repo.id === repoId)!.path
  return {
    key: `worktree:${repoId}::${path}`,
    recordKey: `${repoId}::${path}`,
    info: { key: '', name, projectName: null, path, comment: '', archived: false },
    file: checklistFile(''),
    entries,
    unhandled: entries.filter((e) => e.state === 'open' || e.state === 'dispatched').length
  }
}

function inRepo(key: string, ...repos: string[]): BoardReviewEntry {
  const base = item(key, 'open')
  return { ...base, entry: { ...base.entry, repos, reposSource: repos.length ? 'explicit' : null } }
}

function inRepos(name: string, entries: BoardReviewEntry[]) {
  return workspace('solo', name, entries)
}

describe('groupReviewByRepo', () => {
  const both = inRepo('R-1', 'erp', 'erp-html')
  const ws1 = inRepos('one', [both, inRepo('R-2', 'erp'), inRepo('R-3')])
  const ws2 = inRepos('two', [inRepo('R-4', 'erp-html')])

  it('lists a multi-repository entry under each repository and the unidentified group last', () => {
    const repos = groupReviewByRepo([ws2, ws1])
    expect(repos.map((r) => [r.repo, r.unhandled])).toEqual([
      ['erp', 2],
      ['erp-html', 2],
      ['', 1]
    ])
    const erp = repos[0]!.workspaces
    expect(erp.map((w) => w.entries.map((e) => e.entry.key))).toEqual([['R-1', 'R-2']])
    expect(erp[0]!.alsoIn.get('R-1')).toEqual(['erp-html'])
    expect(repos[1]!.workspaces.map((w) => w.workspace.info.name)).toEqual(['one', 'two'])
  })

  it('selects a multi-repository entry once and counts it once in picks', () => {
    const repos = groupReviewByRepo([ws1, ws2])
    const id = reviewSelectionId(ws1.key, 'R-1')
    const selected = new Set([id])
    const idsIn = (repo: number): string[] =>
      repos[repo]!.workspaces.flatMap((w) =>
        reviewCheckableIds(w, { showSettled: false, query: '' })
      )
    expect(idsIn(0)).toContain(id)
    expect(idsIn(1)).toContain(id)
    expect(reviewCheckState(idsIn(0), selected)).toBe('indeterminate')
    const ordered = [...new Set(repos.flatMap((r) => r.workspaces.map((w) => w.workspace)))]
    const picks = collectReviewPicks(ordered, selected)
    expect(picks.map((p) => p.picked.map((e) => e.entry.key))).toEqual([['R-1']])
  })
})

describe('selection', () => {
  const a = workspace('child-a', 'alpha', [
    item('R-1', 'open'),
    item('R-2', 'fixed'),
    item('R-3', 'wontfix', 'reviewer')
  ])
  const b = workspace('child-b', 'beta', [item('R-1', 'open'), item('R-4', 'wontfix', 'board')])

  it('keeps the same entry key in two workspaces apart', () => {
    const picks = collectReviewPicks([a, b], new Set([reviewSelectionId(a.key, 'R-1')]))
    expect(picks.map((p) => p.workspace.info.name)).toEqual(['alpha'])
  })

  it('ignores final entries and separates dispatchable from picked', () => {
    const all = new Set([
      reviewSelectionId(a.key, 'R-1'),
      reviewSelectionId(a.key, 'R-2'),
      reviewSelectionId(a.key, 'R-3'),
      reviewSelectionId(b.key, 'R-4')
    ])
    const picks = collectReviewPicks([a, b], all)
    expect(picks.map((p) => [p.picked.length, p.chosen.length])).toEqual([
      [1, 1],
      [1, 0]
    ])
  })

  it('a row checkbox covers unhandled pickable entries the filter shows', () => {
    const filter = { showSettled: true, query: '' }
    expect(reviewCheckableIds(a, filter)).toEqual([reviewSelectionId(a.key, 'R-1')])
    expect(visibleReviewEntries(a, { showSettled: false, query: '' })).toHaveLength(1)
    expect(visibleReviewEntries(a, { showSettled: true, query: 'r-2' })).toHaveLength(1)
    expect(reviewCheckState(['x', 'y'], new Set(['x']))).toBe('indeterminate')
  })
})

describe('planReviewDispatchUnits', () => {
  const project = { key: 'repo:parent', name: 'Acme' }
  const segment = (key: string, projectOf = project): ReviewDispatchSegment => ({
    key,
    context: { file: checklistFile(''), workspaceName: key, workspaceId: key },
    file: checklistFile(`rc_${key}`),
    entries: [],
    project: projectOf
  })
  const bots: Record<string, string> = { a: 'bot1', b: 'bot1', c: 'bot2', d: 'bot1' }
  const botIdOf = (s: ReviewDispatchSegment): string => bots[s.key]!
  const other = { key: 'repo:other', name: 'Other' }
  const segments = [segment('a'), segment('b'), segment('c'), segment('d', other)]

  it('merges only same-project same-bot segments that were ticked', () => {
    const group = reviewMergeGroupId(project, 'bot1')
    expect(mergeableReviewGroups(segments, botIdOf).size).toBe(1)
    expect(
      planReviewDispatchUnits(segments, botIdOf, new Set()).map((u) => u.segments.length)
    ).toEqual([1, 1, 1, 1])
    const units = planReviewDispatchUnits(segments, botIdOf, new Set([group]))
    expect(units.map((u) => u.segments.map((s) => s.key))).toEqual([['a', 'b'], ['c'], ['d']])
  })

  it('records a merged message against each workspace', () => {
    const merged = planReviewDispatchUnits(
      segments,
      botIdOf,
      new Set([reviewMergeGroupId(project, 'bot1')])
    )[0]!
    const args = buildReviewUnitArgs(
      merged,
      { kind: 'bot', botId: 'bot1', botName: 'B', chat: 'new' },
      'merged',
      'x'
    )
    expect(args.messages).toHaveLength(1)
    expect(args.messages[0]!.targets?.map((t) => t.checklistId)).toEqual(['rc_a', 'rc_b'])
  })
})
