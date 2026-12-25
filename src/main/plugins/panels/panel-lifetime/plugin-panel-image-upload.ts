import { randomUUID } from 'node:crypto'
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import type { PluginCapabilityKind } from '../../../../shared/plugins/capabilities/plugin-capabilities'
import {
  PLUGIN_PANEL_IMAGE_MAX_BYTES,
  readPluginImageHeader
} from '../../../../shared/plugins/images/plugin-image-format'
import {
  inspectPluginImageInput,
  PLUGIN_IMAGE_INPUT_MAX_BYTES,
  PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE,
  type PluginImageInputRejection
} from '../../../../shared/plugins/images/plugin-image-input'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { pluginDataDir, pluginImagesDir } from '../../storage/plugin-storage-store'

const bytesSchema = lazyZodSchema(() =>
  z.custom<Uint8Array>((value) => value instanceof Uint8Array)
)
export const pluginPanelImageUploadSchema = lazyZodSchema(() =>
  z
    .object({
      sessionToken: z.string().min(1).max(256),
      name: z.string().max(4096),
      bytes: bytesSchema,
      preview: bytesSchema.optional()
    })
    .strict()
)

export type PluginPanelImageUploadResult =
  | { ok: true; src: string; preview: string; name: string; size: number }
  | { ok: false; reason: Exclude<PluginImageInputRejection, 'count'> }

export type PluginPanelImageUploadDependencies = {
  /** Null unless the session belongs to an approved, enabled components panel. */
  resolveComponentsPanelPlugin: (sessionToken: string) => string | null
  grantedCapabilities: (pluginKey: string) => readonly PluginCapabilityKind[] | null
  pluginsDataDir: string
}

/** Creates `directory` if missing; throws unless it is a real folder, not a link to elsewhere. */
async function ensureRealDirectory(directory: string): Promise<void> {
  await mkdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') {
      throw error
    }
  })
  if ((await realpath(directory)) !== directory) {
    throw new Error('not a real directory')
  }
}

async function uploadsDir(pluginsDataDir: string, pluginKey: string): Promise<string> {
  await mkdir(pluginsDataDir, { recursive: true })
  const root = await realpath(resolve(pluginsDataDir))
  const images = pluginImagesDir(root, pluginKey)
  const uploads = join(images, 'uploads')
  for (const directory of [pluginDataDir(root, pluginKey), images, uploads]) {
    await ensureRealDirectory(directory)
  }
  return uploads
}

function fileName(name: string): string {
  const last = name.split(/[\\/]/).pop() ?? ''
  return last.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').slice(0, 255)
}

function isStillPreview(bytes: Uint8Array): boolean {
  const info = readPluginImageHeader(bytes)
  return (
    bytes.length <= PLUGIN_PANEL_IMAGE_MAX_BYTES &&
    typeof info !== 'string' &&
    info.format === 'png' &&
    info.width <= PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE &&
    info.height <= PLUGIN_IMAGE_INPUT_PREVIEW_MAX_SIDE
  )
}

/**
 * Saves one picture a components panel's `ImageInput` took into its plugin's `images/uploads/`.
 * The renderer's own checks are not trusted: type, size and preview are judged again here.
 */
export async function writePluginPanelImage(
  dependencies: PluginPanelImageUploadDependencies,
  args: unknown
): Promise<PluginPanelImageUploadResult> {
  const parsed = pluginPanelImageUploadSchema.safeParse(args)
  if (!parsed.success) {
    return { ok: false, reason: 'failed' }
  }
  const { sessionToken, name, bytes, preview } = parsed.data
  const pluginKey = dependencies.resolveComponentsPanelPlugin(sessionToken)
  if (!pluginKey || !dependencies.grantedCapabilities(pluginKey)?.includes('storage:own')) {
    return { ok: false, reason: 'failed' }
  }
  if (bytes.length > PLUGIN_IMAGE_INPUT_MAX_BYTES) {
    return { ok: false, reason: 'size' }
  }
  const info = inspectPluginImageInput(bytes)
  if (!info) {
    return { ok: false, reason: 'type' }
  }
  const stillPreview = info.displayable ? null : preview
  if (stillPreview !== null && !(stillPreview && isStillPreview(stillPreview))) {
    return { ok: false, reason: 'failed' }
  }
  const written: string[] = []
  try {
    const directory = await uploadsDir(dependencies.pluginsDataDir, pluginKey)
    const save = async (extension: string, data: Uint8Array): Promise<string> => {
      const file = `${randomUUID()}.${extension}`
      written.push(join(directory, file))
      await writeFile(join(directory, file), data, { flag: 'wx' })
      return `uploads/${file}`
    }
    const src = await save(info.extension, bytes)
    return {
      ok: true,
      src,
      preview: stillPreview ? await save('png', stillPreview) : src,
      name: fileName(name) || `image.${info.extension}`,
      size: bytes.length
    }
  } catch {
    await Promise.all(written.map((path) => rm(path, { force: true }).catch(() => {})))
    return { ok: false, reason: 'failed' }
  }
}
