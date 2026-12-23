// Fetches the pictures of the screens a Stitch call made, for that call's row.

import { access } from 'node:fs/promises'
import type { AgentJournalToolCallItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readMcpAppToolResult } from '../../../shared/native-chat/mcp-apps/native-chat-mcp-app'
import {
  readStitchResultContent,
  type StitchGeneratedScreen
} from '../../../shared/native-chat/tools/generated-screens/stitch-generated-screens'
import { getAgentSessionAttachmentStore } from '../agent-session-attachments/agent-session-attachment-store-registry'
import { storeToolImage } from '../agent-session-attachments/store-tool-image'

export const STITCH_DOWNLOAD_TOOL = 'download_file'
const FETCH_ATTEMPTS = 2
// A screenshot just generated may not be ready yet.
const RETRY_DELAY_MS = 1_500
const MAX_QUEUED_CALLS = 16

export type StitchScreenRowFields = Pick<
  AgentJournalToolCallItem,
  'generatedScreens' | 'outputImagePaths'
>
/** `download_file` on the server that made the screens. */
export type StitchDownload = (name: string) => Promise<unknown>
/** A download the person or their settings refused: asking again would only interrupt them. */
export class StitchDownloadRefused extends Error {}

async function storeDownloadedImage(reply: unknown): Promise<string | null> {
  const result = readMcpAppToolResult(reply)
  const { image, imageMetadata } = readStitchResultContent(result) ?? {}
  const mimeType =
    typeof imageMetadata === 'object' && imageMetadata !== null && 'mimeType' in imageMetadata
      ? imageMetadata.mimeType
      : null
  if (result?.isError || typeof image !== 'string' || typeof mimeType !== 'string') {
    return null
  }
  // Stitch names the bare subtype (`png`).
  const path = storeToolImage(mimeType.includes('/') ? mimeType : `image/${mimeType}`, image)
  if (!path) {
    return null
  }
  await getAgentSessionAttachmentStore()?.whenWritten(path)
  // The store swallows a failed write.
  return access(path).then(
    () => path,
    () => null
  )
}

async function fetchImage(download: StitchDownload, name: string): Promise<string | null> {
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    }
    try {
      const path = await storeDownloadedImage(await download(name))
      if (path) {
        return path
      }
    } catch (error) {
      if (error instanceof StitchDownloadRefused) {
        throw error
      }
    }
  }
  return null
}

async function rowFields(
  screens: readonly StitchGeneratedScreen[],
  download: StitchDownload | null
): Promise<StitchScreenRowFields> {
  const generatedScreens: NonNullable<StitchScreenRowFields['generatedScreens']> = []
  let ask = download
  // One picture at a time: each is held whole in memory, and may ask the person first.
  for (const { screenshotName, ...screen } of screens) {
    const imagePath =
      ask && screenshotName
        ? await fetchImage(ask, screenshotName).catch(() => {
            // Refused: the call's other screens keep their titles without asking again.
            ask = null
            return null
          })
        : null
    generatedScreens.push({ ...screen, ...(imagePath ? { imagePath } : {}) })
  }
  const paths = [...new Set(generatedScreens.flatMap((screen) => screen.imagePath ?? []))]
  return { generatedScreens, ...(paths.length > 0 ? { outputImagePaths: paths } : {}) }
}

export class StitchScreenCapture {
  private queue: Promise<unknown> = Promise.resolve()
  private queued = 0

  /** Past this a call gets its titles at once, so a stalled server can't pile calls up. */
  get full(): boolean {
    return this.queued >= MAX_QUEUED_CALLS
  }

  capture(
    screens: readonly StitchGeneratedScreen[],
    download: StitchDownload | null
  ): Promise<StitchScreenRowFields> {
    if (!download || this.full) {
      return rowFields(screens, null)
    }
    this.queued++
    const run = this.queue.then(() => rowFields(screens, download))
    this.queue = run.catch(() => null).finally(() => this.queued--)
    return run
  }
}
