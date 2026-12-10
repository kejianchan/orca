// Folder listings for the Project explorer, read only when a folder is open, the way the Files tab
// reads its tree. The listings live with the mounted panel; opening it again reads open folders anew.
import { useCallback, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import { describeFileExplorerReadError } from '../../right-sidebar/file-explorer/panel/file-explorer-read-error'

export type BotProjectExplorerListing =
  | { state: 'loading' }
  | { state: 'loaded'; entries: DirEntry[] }
  | { state: 'failed'; error: string }

/** Reads on the bot's own host, outside any workspace: the Project's folders are named in full. */
export function useBotProjectExplorerListings(target: RuntimeClientTarget): {
  listings: Record<string, BotProjectExplorerListing>
  /** Reads the folders not read yet. */
  ensureLoaded: (folders: readonly string[]) => void
  /** Reads these folders again, dropping replies still on their way. */
  refresh: (folders: readonly string[]) => void
} {
  const [listings, setListings] = useState<Record<string, BotProjectExplorerListing>>({})
  const requested = useRef(new Set<string>())
  const generation = useRef(0)

  const load = useCallback(
    (dirPath: string): void => {
      requested.current.add(dirPath)
      const readGeneration = generation.current
      // A refresh keeps the folder's last listing on screen until the new one arrives.
      setListings((prev) =>
        prev[dirPath]?.state === 'loaded' ? prev : { ...prev, [dirPath]: { state: 'loading' } }
      )
      const followSymlinks = useAppStore.getState().settings?.followSymlinkedDirectories === true
      const context: RuntimeFileOperationArgs = { target, worktreeId: null, worktreePath: null }
      readRuntimeDirectory(context, dirPath, followSymlinks ? { followSymlinks } : {})
        .then((entries) => {
          if (readGeneration !== generation.current) {
            return
          }
          setListings((prev) => ({ ...prev, [dirPath]: { state: 'loaded', entries } }))
        })
        .catch((error: unknown) => {
          if (readGeneration !== generation.current) {
            return
          }
          setListings((prev) => ({
            ...prev,
            [dirPath]: { state: 'failed', error: describeFileExplorerReadError(error) }
          }))
        })
    },
    [target]
  )

  const ensureLoaded = useCallback(
    (folders: readonly string[]) => {
      for (const dirPath of folders) {
        if (!requested.current.has(dirPath)) {
          load(dirPath)
        }
      }
    },
    [load]
  )

  const refresh = useCallback(
    (folders: readonly string[]) => {
      generation.current += 1
      requested.current = new Set()
      for (const dirPath of folders) {
        load(dirPath)
      }
    },
    [load]
  )

  return { listings, ensureLoaded, refresh }
}
