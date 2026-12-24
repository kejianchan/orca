/** Rules for a picture a person hands a panel's `ImageInput`: shared by renderer, main and testing. */

import { PLUGIN_PANEL_IMAGE_MAX_BYTES, readPluginImageHeader } from './plugin-image-format'

export const PLUGIN_IMAGE_INPUT_MAX_BYTES = 10 * 1024 * 1024
/** The longest side of the still preview made for a picture `Image` cannot draw as it is. */
export const PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE = 2048

export type PluginImageInputRejection = 'type' | 'size' | 'count' | 'failed'

export type PluginImageInputInfo = {
  extension: 'png' | 'jpg' | 'webp' | 'gif'
  /** `Image` can draw the original as it is. */
  displayable: boolean
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

function extensionOf(bytes: Uint8Array): PluginImageInputInfo['extension'] | null {
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') {
    return 'png'
  }
  if (ascii(bytes, 0, 3) === '\xff\xd8\xff') {
    return 'jpg'
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'webp'
  }
  const gif = ascii(bytes, 0, 6)
  return gif === 'GIF87a' || gif === 'GIF89a' ? 'gif' : null
}

/** Judged from the file header only; null = not a supported picture. */
export function inspectPluginImageInput(bytes: Uint8Array): PluginImageInputInfo | null {
  const extension = extensionOf(bytes)
  if (!extension) {
    return null
  }
  return {
    extension,
    displayable:
      bytes.length <= PLUGIN_PANEL_IMAGE_MAX_BYTES &&
      typeof readPluginImageHeader(bytes) !== 'string'
  }
}
