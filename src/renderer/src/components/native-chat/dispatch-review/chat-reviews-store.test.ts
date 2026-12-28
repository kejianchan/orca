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

  it('reads every mounted row past one request, and forgets unmounted ones', async () => {
    const { read, subscribe } = stubApi()
    const ids = Array.from({ length: 501 }, (_, index) => `d${index}`)
    const stops = ids.map((id) => subscribeChatReviews('long', id, () => {}))
    await vi.waitFor(() => expect(chatReviewsSnapshot('long')?.recorded).toHaveProperty('d500'))
    expect(read.mock.calls.map(([args]) => args.dispatchIds?.length)).toEqual([500, 1])

    stops.slice(1).forEach((unsubscribe) => unsubscribe())
    read.mockClear()
    subscribe.mock.calls[0][0]()
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    expect(read.mock.calls[0][0].dispatchIds).toEqual(['d0'])
    stops[0]()
  })

  it('stays empty without an error on a preload that has no such call', () => {
    vi.stubGlobal('api', { aiVault: {} })
    subscribeChatReviews('old-host', 'a', () => {})()
    expect(chatReviewsSnapshot('old-host')).toBeNull()
  })
})
