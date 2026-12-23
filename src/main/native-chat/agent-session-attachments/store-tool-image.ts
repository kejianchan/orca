import { base64DecodedByteLength } from '../../../shared/agent-session/agent-session-attachments'
import { assertRasterImagePreviewWithinLimits } from '../../../shared/file-preview/raster-image-preview-limits'
import { LOCAL_PREVIEWABLE_BINARY_MAX_BYTES } from '../../runtime/files/file-preview-budget'
import { getAgentSessionAttachmentStore } from './agent-session-attachment-store-registry'

// Raster only: SVG is script-capable markup, not a picture tile.
const RASTER_EXTENSIONS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/gif', '.gif'],
  ['image/webp', '.webp'],
  ['image/bmp', '.bmp']
])

/** The store path of a base64 image a tool returned, or null when it isn't a safe raster image. */
export function storeToolImage(mimeType: string, data: string): string | null {
  const type = mimeType.split(';')[0]!.trim().toLowerCase()
  const extension = RASTER_EXTENSIONS.get(type)
  const store = getAgentSessionAttachmentStore()
  if (!extension || !store || base64DecodedByteLength(data) > LOCAL_PREVIEWABLE_BINARY_MAX_BYTES) {
    return null
  }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length === 0 || bytes.length > LOCAL_PREVIEWABLE_BINARY_MAX_BYTES) {
    return null
  }
  try {
    // Agent bytes are untrusted: refuse non-images and decode bombs before any client draws them.
    assertRasterImagePreviewWithinLimits(bytes, type)
    return store.storeContent(bytes, extension)
  } catch {
    return null
  }
}
