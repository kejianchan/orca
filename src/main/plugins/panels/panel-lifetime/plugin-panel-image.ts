import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import { isPluginDeclarativeImagePath } from '../../../../shared/plugins/declarative/plugin-declarative-content-props'
import {
  PLUGIN_IMAGE_MIME,
  readPluginImageHeader
} from '../../../../shared/plugins/images/plugin-image-format'
import { readContainedPluginArtifactBytes } from '../../artifacts/plugin-contained-artifact'
import { pluginImagesDir } from '../../storage/plugin-storage-store'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'

/** One `Image` (or Markdown image) file; larger images belong in the plugin's own HTML panels. */
export const PLUGIN_PANEL_IMAGE_MAX_BYTES = 8 * 1024 * 1024

export const pluginPanelImageRequestSchema = lazyZodSchema(() =>
  z
    .object({
      sessionToken: z.string().min(1).max(256),
      path: z.string().max(512).refine(isPluginDeclarativeImagePath),
      source: z.enum(['plugin', 'data']).optional()
    })
    .strict()
)

export type PluginPanelImage = { contentType: string; bytes: Uint8Array }

export type PluginPanelImageDependencies = {
  /** Both answer null unless the session belongs to an approved, enabled components panel. */
  resolveComponentsPanelRoot: (sessionToken: string) => string | null
  resolveComponentsPanelPlugin: (sessionToken: string) => string | null
  pluginsDataDir: string
}

/**
 * The plugin's data images folder, or null unless it is a real folder exactly where Orca puts it.
 * Why: a link in its place would move the containment root onto whatever it points at.
 */
async function resolvePluginImagesRoot(
  pluginsDataDir: string,
  pluginKey: string
): Promise<string | null> {
  const expected = pluginImagesDir(await realpath(resolve(pluginsDataDir)), pluginKey)
  return (await realpath(expected)) === expected ? expected : null
}

/**
 * Bytes of an image file for a live components-panel session: inside the plugin, or (`source:
 * 'data'`) inside its data images folder, read with the same containment rules as the plugin's
 * frame assets and the same header check as its declared images (a static PNG, JPEG or WebP within
 * bounds, judged before any decoder runs). Null for anything else: the renderer never loads a
 * panel image from anywhere but here.
 */
export async function readPluginPanelImage(
  dependencies: PluginPanelImageDependencies,
  args: unknown
): Promise<PluginPanelImage | null> {
  const parsed = pluginPanelImageRequestSchema.safeParse(args)
  if (!parsed.success) {
    return null
  }
  const { sessionToken, path, source } = parsed.data
  try {
    let rootDir: string | null
    if (source === 'data') {
      const pluginKey = dependencies.resolveComponentsPanelPlugin(sessionToken)
      rootDir = pluginKey
        ? await resolvePluginImagesRoot(dependencies.pluginsDataDir, pluginKey)
        : null
    } else {
      rootDir = dependencies.resolveComponentsPanelRoot(sessionToken)
    }
    if (!rootDir) {
      return null
    }
    const bytes = await readContainedPluginArtifactBytes(
      rootDir,
      path,
      PLUGIN_PANEL_IMAGE_MAX_BYTES
    )
    const info = readPluginImageHeader(bytes)
    return typeof info === 'string'
      ? null
      : { contentType: PLUGIN_IMAGE_MIME[info.format], bytes: new Uint8Array(bytes) }
  } catch {
    return null
  }
}
