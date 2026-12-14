import { describe, expect, it } from 'vitest'
import {
  BOARD_WORKSPACE_STATUS_IDS,
  boardWorkspaceStatusAfterDispatch,
  boardWorkspaceStatusLabel,
  effectiveBoardWorkspaceStatus,
  isBoardWorkspaceStatusId
} from './board-workspace-status'

describe('board workspace statuses', () => {
  it('lists the four statuses in workflow order', () => {
    expect(BOARD_WORKSPACE_STATUS_IDS).toEqual([
      'in-progress',
      'awaiting-acceptance',
      'pending-release',
      'released'
    ])
  })

  it('accepts only its own ids, never Orca workspace status ids', () => {
    expect(isBoardWorkspaceStatusId('pending-release')).toBe(true)
    expect(isBoardWorkspaceStatusId('completed')).toBe(false)
    expect(isBoardWorkspaceStatusId('in-review')).toBe(false)
    expect(isBoardWorkspaceStatusId(undefined)).toBe(false)
  })

  it('shows in progress for a workspace with no record', () => {
    expect(effectiveBoardWorkspaceStatus(null)).toBe('in-progress')
    expect(
      effectiveBoardWorkspaceStatus({ status: 'released', updatedAt: 1, source: 'board' })
    ).toBe('released')
  })

  it('reopens awaiting acceptance and released on a new dispatch; pending release stays', () => {
    expect(boardWorkspaceStatusAfterDispatch('awaiting-acceptance')).toBe('in-progress')
    expect(boardWorkspaceStatusAfterDispatch('released')).toBe('in-progress')
    expect(boardWorkspaceStatusAfterDispatch('pending-release')).toBeNull()
    expect(boardWorkspaceStatusAfterDispatch('in-progress')).toBeNull()
    expect(boardWorkspaceStatusAfterDispatch(null)).toBeNull()
  })

  it('labels in Chinese for zh UI languages and English otherwise', () => {
    expect(boardWorkspaceStatusLabel('pending-release', 'zh')).toBe('待发布')
    expect(boardWorkspaceStatusLabel('awaiting-acceptance', 'zh-Hant')).toBe('待验收')
    expect(boardWorkspaceStatusLabel('released', 'zh')).toBe('已发布')
    expect(boardWorkspaceStatusLabel('in-progress', 'zh')).toBe('进行中')
    expect(boardWorkspaceStatusLabel('pending-release', 'en')).toBe('Ready to release')
    expect(boardWorkspaceStatusLabel('in-progress', 'ja')).toBe('In progress')
    expect(boardWorkspaceStatusLabel('released', undefined)).toBe('Released')
  })
})
