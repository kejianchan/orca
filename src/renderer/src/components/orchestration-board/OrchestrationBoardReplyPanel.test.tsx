// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionRelationView } from '../../../../shared/session-relations/session-relation-types'
import { buildOrchestrationBoard } from './orchestration-board-model'
import type { BoardReplyTarget } from './orchestration-board-reply'

const reply = vi.hoisted(() => {
  const value: {
    target: BoardReplyTarget | null
    sending: boolean
    send: (kind: string, body: string) => Promise<boolean>
  } = { target: null, sending: false, send: async () => true }
  return { ...value, send: vi.fn(value.send) }
})

vi.mock('./use-orchestration-board-reply', () => ({
  useOrchestrationBoardReply: () => reply
}))

const { OrchestrationBoardReplyPanel } = await import('./OrchestrationBoardReplyPanel')

const NOW = Date.UTC(2026, 11, 10, 12)

function nodes(live: NonNullable<SessionRelationView['live']>) {
  const [root] = buildOrchestrationBoard(
    [
      {
        parent: { agent: 'claude', sessionId: 'm' },
        child: { agent: 'codex', sessionId: 'w' },
        dispatchId: 'ctx_1',
        recordedAt: NOW,
        live
      }
    ],
    [],
    NOW
  )
  return { node: root.node.children[0], parent: root.node }
}

const CHAT: BoardReplyTarget = {
  kind: 'chat',
  worktreeId: 'wt',
  messageTarget: { kind: 'structured-session', sessionId: 's' }
}
const TERMINAL: BoardReplyTarget = {
  kind: 'terminal',
  worktreeId: 'wt',
  messageTarget: { kind: 'terminal', tabId: 't', leafId: 'l' }
}

afterEach(() => {
  cleanup()
  reply.target = null
  reply.send.mockClear()
})

describe('OrchestrationBoardReplyPanel', () => {
  it('sends a reply to a chat main session at once and clears the box', async () => {
    reply.target = CHAT
    const { node, parent } = nodes({ status: 'dispatched', pendingQuestion: 'Which year?' })
    render(<OrchestrationBoardReplyPanel node={node} parent={parent} onOpenSession={vi.fn()} />)
    expect(screen.queryByText('Approve')).toBeNull()
    const box = screen.getByLabelText<HTMLTextAreaElement>('Reply to the main session')
    fireEvent.change(box, { target: { value: '2026' } })
    fireEvent.click(screen.getByText('Send reply'))
    await waitFor(() => expect(reply.send).toHaveBeenCalledWith('reply', '2026'))
    await waitFor(() => expect(box.value).toBe(''))
  })

  it('asks once more before typing into a terminal main session', async () => {
    reply.target = TERMINAL
    const { node, parent } = nodes({ status: 'completed', awaiting: 'review' })
    render(<OrchestrationBoardReplyPanel node={node} parent={parent} onOpenSession={vi.fn()} />)
    fireEvent.click(screen.getByText('Approve'))
    expect(reply.send).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByText('Confirm approve'))
    await waitFor(() => expect(reply.send).toHaveBeenCalledWith('approve', ''))
  })

  it('offers to open the main session when it is not open', () => {
    const { node, parent } = nodes({ status: 'completed', awaiting: 'reply' })
    render(<OrchestrationBoardReplyPanel node={node} parent={parent} onOpenSession={vi.fn()} />)
    expect(screen.queryByLabelText('Reply to the main session')).toBeNull()
    expect(screen.getByText(/not open in a tab/)).toBeTruthy()
  })

  it('shows nothing for a worker that waits on no one', () => {
    reply.target = CHAT
    const { node, parent } = nodes({ status: 'dispatched' })
    const { container } = render(
      <OrchestrationBoardReplyPanel node={node} parent={parent} onOpenSession={vi.fn()} />
    )
    expect(container.textContent).toBe('')
  })
})
