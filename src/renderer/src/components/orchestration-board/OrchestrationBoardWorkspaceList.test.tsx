// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useState } from 'react'
import type { BoardWorkspaceGroup } from './orchestration-board-workspace-groups'
import { OrchestrationBoardWorkspaceList } from './OrchestrationBoardWorkspaceList'

const NOW = Date.UTC(2026, 11, 14, 12)

afterEach(() => {
  cleanup()
})

const group = (key: string, section: BoardWorkspaceGroup['section']): BoardWorkspaceGroup => ({
  key,
  workspace: {
    key,
    label: key,
    path: `/w/${key}`,
    info: { key, name: key, projectName: null, path: `/w/${key}`, comment: '', archived: false }
  },
  entries: [],
  counts: {},
  attention: 0,
  lastActivityAt: NOW,
  section
})

function List({ groups }: { groups: BoardWorkspaceGroup[] }): React.JSX.Element {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [releasedOpen, setReleasedOpen] = useState(false)
  return (
    <OrchestrationBoardWorkspaceList
      groups={groups}
      selectedKey={null}
      now={NOW}
      historyOpen={historyOpen}
      onHistoryOpenChange={setHistoryOpen}
      releasedOpen={releasedOpen}
      onReleasedOpenChange={setReleasedOpen}
      onSelect={() => {}}
    />
  )
}

it('folds released workspaces under their own heading, and opens them on click', () => {
  render(<List groups={[group('live', 'active'), group('shipped', 'released')]} />)
  expect(screen.getByText('live')).toBeTruthy()
  const heading = screen.getByRole('button', { name: /Released \(1\)/ })
  expect(heading.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('shipped')).toBeNull()
  fireEvent.click(heading)
  expect(heading.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('shipped')).toBeTruthy()
})

it('shows no released heading when nothing is released', () => {
  render(<List groups={[group('live', 'active')]} />)
  expect(screen.queryByRole('button', { name: /Released/ })).toBeNull()
})
