import { describe, expect, it } from 'vitest'
import { parseReviewBoardState } from './review-checklist-store'

describe('parseReviewBoardState', () => {
  it('drops broken records and reads a worktree-prefixed key as its bare id', () => {
    expect(parseReviewBoardState('[]')).toBeNull()
    expect(
      parseReviewBoardState(
        JSON.stringify({
          workspaces: {
            'worktree:repo::/w/a': {
              ok: { fingerprint: 'f', dispatches: [{ at: 1, target: { kind: 'x' } }] },
              bad: { dispatches: [] }
            }
          }
        })
      )
    ).toEqual({ 'repo::/w/a': { ok: { fingerprint: 'f', dispatches: [], wontfix: null } } })
  })
})
