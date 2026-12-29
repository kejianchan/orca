// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DispatchReviewNote } from '../../../../../shared/session-relations/dispatch-review-types'
import { NativeChatVisualOwnerContext } from '../../../lib/agent-session/tab-identity/native-chat-visual-owner'
import { NativeChatDispatchReviewRow } from './NativeChatDispatchReviewRow'

function renderRow(
  chat: string,
  recordedAt: number | null,
  environmentId?: string,
  note: Partial<DispatchReviewNote> = {}
) {
  const accept = vi.fn(async () => ({ ok: false, reason: 'not_awaiting' }))
  vi.stubGlobal('api', {
    aiVault: {
      readChatReviews: async () => ({
        own: [],
        others: [],
        moreOthers: 0,
        recorded: { d1: recordedAt === null ? null : { at: recordedAt } }
      }),
      onChatReviewsChanged: () => () => {},
      acceptSessionRelationDispatch: accept
    }
  })
  render(
    <NativeChatVisualOwnerContext
      value={{
        target: environmentId ? { kind: 'environment', environmentId } : { kind: 'local' },
        sessionId: chat,
        worktreeId: 'w'
      }}
    >
      <NativeChatDispatchReviewRow
        note={{ dispatchId: 'd1', kind: 'accepted', title: 'Export', at: 5, ...note }}
      />
    </NativeChatVisualOwnerContext>
  )
  return accept
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('dispatch review row', () => {
  it('undoes once per click and says why it could not', async () => {
    const accept = renderRow('holds', 5)
    const undo = await screen.findByRole('button', { name: 'Undo' })
    fireEvent.click(undo)
    fireEvent.click(undo)
    expect((await screen.findByRole('alert')).textContent).toContain('cannot be accepted')
    expect(accept).toHaveBeenCalledTimes(1)
    expect(accept).toHaveBeenCalledWith({
      dispatchId: 'd1',
      accepted: false,
      chatSessionId: 'holds'
    })
  })

  it('reads as undone once the record is gone or replaced', async () => {
    renderRow('replaced', 9)
    expect(await screen.findByText('Undone')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('keeps a request for changes as it is, with nothing to undo', () => {
    renderRow('changes', null, undefined, { kind: 'changes' })
    expect(screen.getByText('Needs changes')).toBeTruthy()
    expect(screen.getByText(', not recorded as accepted')).toBeTruthy()
    expect(screen.queryByText('Undone')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it.each([
    ['asked', null, 'Needs you'],
    ['replied', 7, 'Answered']
  ])('shows a %s question with the helper named beside it', async (chat, recordedAt, label) => {
    renderRow(chat, recordedAt, undefined, { kind: 'needs_you', detail: 'Split the file?' })
    expect(await screen.findByText(label)).toBeTruthy()
    expect(screen.getByText('Split the file?')).toBeTruthy()
    expect(screen.getByText('Export')).toBeTruthy()
  })

  it('draws nothing in a chat on a paired computer', () => {
    renderRow('paired', 5, 'env')
    expect(document.body.textContent).toBe('')
  })
})
