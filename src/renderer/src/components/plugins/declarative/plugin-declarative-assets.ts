import { createContext } from 'react'
import type { PluginLinkClick } from '../../../../../shared/plugins/view/plugin-view-protocol'

export type PluginDeclarativeImageSource = 'plugin' | 'data'

/**
 * An object URL for a plugin image, or null when it cannot be shown. The URL stays valid until
 * `release`, which every caller must call once it stops showing the image.
 */
export type PluginDeclarativeImageLoader = (
  path: string,
  source: PluginDeclarativeImageSource
) => { url: Promise<string | null>; release: () => void }

/** Saves a picture an `ImageInput` took into the plugin's images folder. */
export type PluginDeclarativeImageAdder = (args: {
  name: string
  bytes: Uint8Array
  preview?: Uint8Array
}) => Promise<
  | { ok: true; src: string; preview: string; name: string; size: number }
  | { ok: false; reason: 'type' | 'size' | 'failed' }
>

/**
 * What a drawn panel needs from its host beyond events: plugin image files (as object URLs the
 * host made from bytes main read inside the plugin) and the checked link-open path.
 */
export type PluginDeclarativeHostServices = {
  loadImage?: PluginDeclarativeImageLoader
  addImage?: PluginDeclarativeImageAdder
  /** Opens an `http(s):`/`mailto:` URL once the control carrying `gestureId` has settled. */
  openLink?: (href: string, gestureId: string, click: PluginLinkClick) => void
}

export const PluginDeclarativeHostServicesContext = createContext<PluginDeclarativeHostServices>({})

/** Links Orca opens outside itself; anything else in Markdown stays text. */
export function isPluginDeclarativeExternalHref(href: string | undefined): href is string {
  return typeof href === 'string' && /^(https?:\/\/|mailto:)/i.test(href) && href.length <= 2048
}
