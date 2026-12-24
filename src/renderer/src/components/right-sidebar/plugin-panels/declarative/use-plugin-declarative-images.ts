import { useEffect, useMemo } from 'react'
import type { PluginDeclarativeImageLoader } from '@/components/plugins/declarative/plugin-declarative-assets'
import { createPluginDeclarativeImageCache } from './plugin-declarative-image-cache'

/**
 * Object URLs for a components panel's plugin images, read by main inside the plugin or its data
 * images folder. All URLs are revoked when the session changes or the panel closes.
 */
export function usePluginDeclarativeImages(
  sessionToken: string | null
): PluginDeclarativeImageLoader {
  const cache = useMemo(
    () =>
      createPluginDeclarativeImageCache(async (path, source) => {
        const read = window.api?.plugins?.panelImage
        return sessionToken && read
          ? read({ sessionToken, path, ...(source === 'data' ? { source } : {}) })
          : null
      }),
    [sessionToken]
  )
  useEffect(() => cache.clear, [cache])
  return cache.load
}
