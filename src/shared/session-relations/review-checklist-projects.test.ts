import { describe, expect, it } from 'vitest'
import type { ReviewBoardState } from './review-checklist-board'
import {
  defaultReviewBotId,
  reviewProjectOf,
  type ReviewProjectSources
} from './review-checklist-projects'

const sources: ReviewProjectSources = {
  repos: [
    { id: 'big', path: '/w/big', displayName: 'Big' },
    { id: 'big-sub', path: '/w/big/sub', displayName: 'BigSub' },
    { id: 'inside', path: '/w/big/sub/inside', displayName: 'Inside' },
    { id: 'chen', path: '/w/chen/main', displayName: 'Chen' },
    { id: 'grouped', path: '/w/big/grouped', displayName: 'Grouped', projectGroupId: 'g1' },
    { id: 'win', path: 'C:\\Work\\Parent', displayName: 'WinParent' },
    { id: 'win-child', path: 'C:\\Work\\Parent\\Child', displayName: 'WinChild' }
  ],
  groups: [{ id: 'g1', name: 'Bots' }],
  folders: [
    { id: 'f1', name: 'scratch', folderPath: '/w/big/scratch' },
    { id: 'f2', name: 'in-group', folderPath: '/w/big/g', projectGroupId: 'g1' }
  ]
}

describe('reviewProjectOf', () => {
  it('prefers the project group over a parent repo', () => {
    expect(reviewProjectOf('grouped::/w/big/grouped/dev', sources)).toEqual({
      key: 'group:g1',
      name: 'Bots'
    })
    expect(reviewProjectOf('folder:f2', sources)).toEqual({ key: 'group:g1', name: 'Bots' })
  })

  it('files a repo lying under another repo with the nearest parent', () => {
    expect(reviewProjectOf('inside::/w/big/sub/inside', sources)).toEqual({
      key: 'repo:big-sub',
      name: 'BigSub'
    })
    expect(reviewProjectOf('big-sub::/w/big/sub/dev_a', sources)).toEqual({
      key: 'repo:big',
      name: 'Big'
    })
    expect(reviewProjectOf('folder:f1', sources)).toEqual({ key: 'repo:big', name: 'Big' })
  })

  it('files a workspace with no parent under its own repo, and a worktree outside it too', () => {
    expect(reviewProjectOf('chen::/w/chen/feat-x/chen', sources)).toEqual({
      key: 'repo:chen',
      name: 'Chen'
    })
  })

  it('works from the key path when the repo is gone, and says unregistered when nothing holds it', () => {
    expect(reviewProjectOf('gone::/w/big/sub/dev_b', sources)).toEqual({
      key: 'repo:big-sub',
      name: 'BigSub'
    })
    expect(reviewProjectOf('gone::/elsewhere/x', sources)).toEqual({
      key: 'unregistered',
      name: '未登记'
    })
    expect(reviewProjectOf('folder:missing', sources).key).toBe('unregistered')
  })

  it('compares Windows paths across separators and case, and does not match a sibling prefix', () => {
    expect(reviewProjectOf('win-child::c:/work/parent/child/dev', sources).key).toBe('repo:win')
    expect(reviewProjectOf('x::/w/bigger/dev', sources).key).toBe('unregistered')
  })
})

describe('defaultReviewBotId', () => {
  const project = { key: 'repo:chen', name: 'Chen' }
  const bots = [
    { id: 'b-start', name: 'Starting Bot' },
    { id: 'b-chen', name: 'Chen Bot' },
    { id: 'b-bound', name: 'Other', projectId: 'repo:chen' }
  ]
  const dispatchTo = (botId: string, at: number) => ({
    fingerprint: 'f',
    wontfix: null,
    dispatches: [
      {
        at,
        target: { kind: 'bot' as const, botId, botName: botId, chat: 'new' as const },
        sessionId: null,
        checklist: 'rc_1'
      }
    ]
  })
  const state: ReviewBoardState = {
    'chen::/w/chen/a': { 'R-1': dispatchTo('b-start', 5) },
    'chen::/w/chen/b': { 'R-2': dispatchTo('b-start', 9), 'R-3': dispatchTo('b-gone', 99) },
    'other::/w/o': { 'R-4': dispatchTo('b-chen', 100) }
  }
  const workspaceKeys = ['chen::/w/chen/a', 'chen::/w/chen/b']

  it('goes bound bot, then latest dispatch of the project, then same name, then nothing', () => {
    expect(defaultReviewBotId({ project, bots, state, workspaceKeys })).toBe('b-bound')
    const unbound = bots.slice(0, 2)
    expect(defaultReviewBotId({ project, bots: unbound, state, workspaceKeys })).toBe('b-start')
    expect(defaultReviewBotId({ project, bots: unbound, state: {}, workspaceKeys })).toBe('b-chen')
    expect(defaultReviewBotId({ project, bots: [bots[0]], state: {}, workspaceKeys })).toBeNull()
  })

  it('binds through a workspace repo when the project is a group', () => {
    expect(
      defaultReviewBotId({
        project: { key: 'group:g1', name: 'Bots' },
        bots,
        state: {},
        workspaceKeys: ['chen::/w/chen/a']
      })
    ).toBe('b-bound')
  })
})
