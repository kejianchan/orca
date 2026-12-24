import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPluginDeclarativeImageCache } from './plugin-declarative-image-cache'

afterEach(() => vi.restoreAllMocks())

describe('plugin declarative image cache', () => {
  it('never revokes a held URL, bounds idle ones, and keeps sources apart', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const cache = createPluginDeclarativeImageCache(async () => ({
      contentType: 'image/png',
      bytes: new Uint8Array([1])
    }))
    const held = cache.load('shown.png', 'data')
    const heldUrl = await held.url
    expect(await cache.load('shown.png', 'plugin').url).not.toBe(heldUrl)
    for (let index = 0; index < 100; index += 1) {
      const image = cache.load(`${index}.png`, 'data')
      expect(await image.url).not.toBeNull()
      image.release()
    }
    await Promise.resolve()
    expect(revoke).toHaveBeenCalledTimes(36)
    expect(revoke).not.toHaveBeenCalledWith(heldUrl)
  })

  it('reads again after a failed read', async () => {
    let calls = 0
    const cache = createPluginDeclarativeImageCache(async () =>
      (calls += 1) === 1 ? null : { contentType: 'image/png', bytes: new Uint8Array([1]) }
    )
    expect(await cache.load('late.png', 'data').url).toBeNull()
    expect(await cache.load('late.png', 'data').url).not.toBeNull()
  })
})
