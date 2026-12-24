import {
  inspectPluginImageInput,
  PLUGIN_IMAGE_INPUT_MAX_BYTES,
  PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE,
  type PluginImageInputRejection
} from '../../../../../shared/plugins/images/plugin-image-input'
import { PLUGIN_PANEL_IMAGE_MAX_BYTES } from '../../../../../shared/plugins/images/plugin-image-format'
import type { PluginDeclarativeImageAdder } from './plugin-declarative-assets'

export type PluginDeclarativeAddedImage = {
  src: string
  preview: string
  name: string
  size: number
}

export type PluginDeclarativeImageIntake =
  | { ok: true; image: PluginDeclarativeAddedImage }
  | { ok: false; name: string; reason: PluginImageInputRejection }

async function encodePng(bitmap: ImageBitmap, maxSide: number): Promise<Blob | null> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

/** A still png small enough for `Image`; a gif or animation gives its first frame. */
async function stillPreview(bitmap: ImageBitmap): Promise<Uint8Array | null> {
  for (let side = PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE; side >= 1; side = Math.floor(side / 2)) {
    const blob = await encodePng(bitmap, side)
    if (!blob) {
      return null
    }
    if (blob.size <= PLUGIN_PANEL_IMAGE_MAX_BYTES) {
      return new Uint8Array(await blob.arrayBuffer())
    }
  }
  return null
}

/**
 * Checks one picture and hands it to the host to save. Null when the control went away before the
 * save started, so nothing is left behind for a form that no longer exists.
 */
export async function intakePluginDeclarativeImage(
  file: File,
  options: { full: boolean; add: PluginDeclarativeImageAdder | undefined; isLive: () => boolean }
): Promise<PluginDeclarativeImageIntake | null> {
  let name = file.name.split(/[\\/]/).pop() || 'image'
  const reject = (reason: PluginImageInputRejection): PluginDeclarativeImageIntake => ({
    ok: false,
    name,
    reason
  })
  // Same order as `orca/testing`: room, then size, then type.
  if (options.full) {
    return reject('count')
  }
  if (file.size > PLUGIN_IMAGE_INPUT_MAX_BYTES) {
    return reject('size')
  }
  let bytes: Uint8Array
  let preview: Uint8Array | undefined
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
    const info = inspectPluginImageInput(bytes)
    if (!info) {
      return reject('type')
    }
    if (!file.name) {
      name = `image.${info.extension}`
    }
    // Why decode even a displayable one: a good header over a broken body must not be saved.
    const bitmap = await createImageBitmap(file)
    try {
      if (!info.displayable) {
        const still = await stillPreview(bitmap)
        if (!still) {
          return reject('type')
        }
        preview = still
      }
    } finally {
      bitmap.close()
    }
  } catch {
    return reject('type')
  }
  if (!options.isLive()) {
    return null
  }
  if (!options.add) {
    return reject('failed')
  }
  try {
    const saved = await options.add({ name, bytes, ...(preview ? { preview } : {}) })
    if (!saved.ok) {
      return reject(saved.reason)
    }
    const { src, preview: shown, name: savedName, size } = saved
    return { ok: true, image: { src, preview: shown, name: savedName, size } }
  } catch {
    return reject('failed')
  }
}

/**
 * The pictures a paste should add. Text wins inside a text field, unless that text is only the
 * copied files' own names (copying picture files in a file manager puts both on the clipboard).
 */
export function pastedPluginImages(data: DataTransfer | null, inTextField: boolean): File[] {
  const images = Array.from(data?.files ?? []).filter((file) => file.type.startsWith('image/'))
  const text = data?.getData('text/plain') ?? ''
  if (images.length === 0 || !inTextField || text === '') {
    return images
  }
  const names = new Set(images.map((file) => file.name))
  const onlyNames = text
    .split(/\r\n|\r|\n/)
    .filter((line) => line !== '')
    .every((line) => names.has(line))
  return onlyNames ? images : []
}
