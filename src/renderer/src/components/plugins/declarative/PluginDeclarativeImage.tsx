import { useContext, useEffect, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { ExpandableMarkdownImage } from '@/components/comment-markdown/MarkdownImageLightbox'
import { useTranslate } from '@/i18n/use-translate'
import type { PluginDeclarativeProps } from '../../../../../shared/plugins/declarative/plugin-declarative-catalog'
import { isPluginDeclarativeImagePath } from '../../../../../shared/plugins/declarative/plugin-declarative-content-props'
import { PluginDeclarativeHostServicesContext } from './plugin-declarative-assets'

// The lightbox is portaled, but its events still bubble through React to a pressable ancestor.
const stopBubble = (event: React.SyntheticEvent): void => event.stopPropagation()
const stopPortalKeys = (event: React.KeyboardEvent): void => {
  if (event.target instanceof Node && !event.currentTarget.contains(event.target)) {
    event.stopPropagation()
  }
}

/** A plugin file, read by main; never a URL, so nothing leaves the machine. */
export function PluginDeclarativeImage({
  src,
  alt,
  size = 'full',
  fit = 'contain',
  rounded = false,
  source = 'plugin',
  zoom = false
}: PluginDeclarativeProps<'Image'>): React.JSX.Element {
  const { loadImage } = useContext(PluginDeclarativeHostServicesContext)
  const t = useTranslate()
  const key = `${source}:${src}`
  const [loaded, setLoaded] = useState<{ key: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!loadImage || !isPluginDeclarativeImagePath(src)) {
      return
    }
    let current = true
    const image = loadImage(src, source)
    void image.url.then((url) => {
      if (current) {
        setLoaded({ key, url })
      }
    })
    return () => {
      current = false
      image.release()
    }
  }, [loadImage, src, source, key])
  const url = loaded?.key === key ? loaded.url : undefined
  if (zoom && url) {
    return (
      <span
        data-size={size}
        className="inline-flex max-w-full data-[size=full]:w-full data-[size=lg]:w-64 data-[size=md]:w-40 data-[size=sm]:w-24 data-[size=xs]:w-12"
        onClick={stopBubble}
        onDoubleClick={stopBubble}
        onKeyDown={stopPortalKeys}
      >
        <ExpandableMarkdownImage
          src={url}
          alt={alt}
          triggerClassName="my-0 w-full overflow-hidden rounded-md border border-border hover:border-ring"
          triggerLabel={
            alt.trim()
              ? t(
                  'auto.components.editor.MarkdownTableOfContentsPanel.65b036a6c8',
                  'Expand {{value0}}',
                  {
                    value0: alt
                  }
                )
              : undefined
          }
          className={
            fit === 'cover'
              ? 'aspect-square h-auto w-full object-cover'
              : 'h-auto w-full object-contain'
          }
          onError={() => setLoaded({ key, url: null })}
          // A new URL for the same file must not reset the open lightbox.
          dialogProps={{ imageKey: key }}
        />
      </span>
    )
  }
  return (
    <span
      data-size={size}
      data-rounded={rounded}
      className="inline-flex max-w-full overflow-hidden data-[rounded=true]:rounded-md data-[size=full]:w-full data-[size=lg]:w-64 data-[size=md]:w-40 data-[size=sm]:w-24 data-[size=xs]:w-12"
    >
      {url ? (
        <img
          src={url}
          alt={alt}
          data-fit={fit}
          draggable={false}
          className="h-auto w-full data-[fit=contain]:object-contain data-[fit=cover]:aspect-square data-[fit=cover]:object-cover"
        />
      ) : url === null ? (
        <span
          role="img"
          aria-label={alt || undefined}
          className="flex aspect-video w-full items-center justify-center rounded-md border border-dashed border-border text-muted-foreground"
        >
          <ImageOff aria-hidden className="size-4" />
        </span>
      ) : (
        <span aria-hidden className="block aspect-video w-full rounded-md bg-muted" />
      )}
    </span>
  )
}
