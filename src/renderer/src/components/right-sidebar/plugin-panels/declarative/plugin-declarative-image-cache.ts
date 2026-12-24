import type {
  PluginDeclarativeImageLoader,
  PluginDeclarativeImageSource
} from '@/components/plugins/declarative/plugin-declarative-assets'

/** How many images nothing is showing stay cached; shown ones are never dropped. */
export const MAX_IDLE_PLUGIN_IMAGES = 64

type ImageRead = (
  path: string,
  source: PluginDeclarativeImageSource
) => Promise<{ contentType: string; bytes: Uint8Array } | null>

type Entry = { url: Promise<string | null>; holders: number }

function revoke(entry: Entry): void {
  void entry.url.then((url) => url && URL.revokeObjectURL(url))
}

/** Object URLs shared by the images on screen, one read per source and path. */
export function createPluginDeclarativeImageCache(read: ImageRead): {
  load: PluginDeclarativeImageLoader
  clear: () => void
} {
  // Insertion order doubles as age: an entry moves to the end when its last holder lets go.
  const entries = new Map<string, Entry>()

  const trim = (): void => {
    const idle = [...entries].filter(([, entry]) => entry.holders === 0)
    for (const [key, entry] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE_PLUGIN_IMAGES))) {
      entries.delete(key)
      revoke(entry)
    }
  }

  const open = (key: string, path: string, source: PluginDeclarativeImageSource): Entry => {
    const entry: Entry = {
      holders: 0,
      url: read(path, source)
        .then((image) =>
          // Copied: a Blob needs bytes backed by a plain ArrayBuffer.
          image
            ? URL.createObjectURL(
                new Blob([new Uint8Array(image.bytes)], { type: image.contentType })
              )
            : null
        )
        .catch(() => null)
        .then((url) => {
          // A failed read is forgotten, so the next mount tries again.
          if (url === null && entries.get(key) === entry) {
            entries.delete(key)
          }
          return url
        })
    }
    entries.set(key, entry)
    return entry
  }

  return {
    load: (path, source) => {
      const key = `${source}:${path}`
      const entry = entries.get(key) ?? open(key, path, source)
      entry.holders += 1
      let released = false
      return {
        url: entry.url,
        release: () => {
          if (released) {
            return
          }
          released = true
          entry.holders -= 1
          if (entry.holders === 0 && entries.get(key) === entry) {
            entries.delete(key)
            entries.set(key, entry)
            trim()
          }
        }
      }
    },
    clear: () => {
      for (const entry of entries.values()) {
        revoke(entry)
      }
      entries.clear()
    }
  }
}
