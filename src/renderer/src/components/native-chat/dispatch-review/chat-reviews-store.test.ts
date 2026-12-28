// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatReviewsSnapshot, subscribeChatReviews } from './chat-reviews-store'

const EMPTY = { own: [], others: [], moreOthers: 0 }

function stubApi() {
  const read = vi.fn(async ({ dispatchIds = [] }: { dispatchIds?: string[] }) => ({
    ...EMPTY,
    recorded: Object.fromEntries(dispatchIds.map((id) => [id, null]))
  }))
  const stop = vi.fn()
  const subscribe = vi.fn((_changed: () => void) => stop)
  vi.stubGlobal('api', { aiVault: { readChatReviews: read, onChatReviewsChanged: subscribe } })
  return { read, subscribe, stop }
}

afterEach(() => vi.unstubAllGlobals())

describe('chat reviews store', () => {
  it('reads once and subscribes once for rows that mount together, and again on a change', async () => {
    const { read, subscribe, stop } = stubApi()
    const stops = ['a', 'b', 'c'].map((id) => subscribeChatReviews('chat', id, () => {}))
    await vi.waitFor(() => expect(chatReviewsSnapshot('chat')).not.toBeNull())
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith({ chatSessionId: 'chat', dispatchIds: ['a', 'b', 'c'] })
    expect(subscribe).toHaveBeenCalledTimes(1)

    subscribe.mock.calls[0][0]()
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))

    stops.forEach((unsubscribe) => unsubscribe())
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('stays empty without an error on a preload that has no such call', () => {
    vi.stubGlobal('api', { aiVault: {} })
    subscribeChatReviews('old-host', 'a', () => {})()
    expect(chatReviewsSnapshot('old-host')).toBeNull()
  })
})
