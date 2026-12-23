import { useMemo, useRef } from 'react'
import { ExternalLink, ImageOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openHttpLink } from '@/lib/browser/navigation/http-link-routing'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import {
  GENERATED_SCREEN_THUMB_HEIGHT,
  nativeChatGeneratedScreensByProject,
  nativeChatGeneratedScreenWidth
} from '../../../../../../shared/native-chat/tools/generated-screens/native-chat-generated-screen-layout'
import { nativeChatRunGeneratedScreens } from '../../../../../../shared/native-chat/tools/generated-screens/native-chat-generated-screens'
import type { NativeChatGeneratedScreen } from '../../../../../../shared/native-chat/tools/native-chat-tool-identity'
import { NativeChatImageViewer, useStoredImageContexts } from '../images/NativeChatImageAttachments'
import { NativeChatImageTile } from '../images/NativeChatImageTile'
import { useNativeChatImagePreviews } from '../images/native-chat-image-original'
import { transcriptImageTiles, type ImageRef } from '../images/transcript-image-source'

const MAX_THUMB_WIDTH = 320

/** Viewer order is the drawn order; screens may share a stored file, so places are by screen id. */
function drawnScreens(screens: readonly NativeChatGeneratedScreen[]) {
  const groups = nativeChatGeneratedScreensByProject(screens)
  const images: ImageRef[] = []
  const imageAt = new Map<string, number>()
  for (const screen of groups.flatMap((group) => group.members)) {
    if (screen.imagePath) {
      imageAt.set(screen.id, images.length)
      images.push({ type: 'image-ref', path: screen.imagePath, alt: screen.title })
    }
  }
  return { groups, images, imageAt }
}

/** The screens a run generated or edited, shown without opening it; click one to view it full size. */
export function NativeChatGeneratedScreens({
  blocks,
  runtimeContext
}: {
  blocks: readonly NativeChatBlock[]
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element | null {
  const screens = useMemo(() => nativeChatRunGeneratedScreens(blocks), [blocks])
  // Most runs generate nothing, so the image hooks mount only for those that do.
  return screens.length > 0 ? (
    <GeneratedScreenList screens={screens} runtimeContext={runtimeContext} />
  ) : null
}

function GeneratedScreenList({
  screens,
  runtimeContext
}: {
  screens: readonly NativeChatGeneratedScreen[]
  runtimeContext?: RuntimeFileOperationArgs | null
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  // Memoized: the viewer follows its image by block identity.
  const { groups, images, imageAt } = useMemo(() => drawnScreens(screens), [screens])
  const contextOf = useStoredImageContexts(images, runtimeContext)
  const tiles = transcriptImageTiles(images, contextOf)
  const { register, selected, setViewing, viewer } = useNativeChatImagePreviews(
    runtimeContext === undefined ? [] : tiles
  )
  const unavailable = t('components.native-chat.composer.imageUnavailable', 'Preview unavailable')
  const projects = groups.filter((group) => group.projectUrl).length
  return (
    <div ref={rootRef} className="mt-1 flex flex-col gap-2">
      {groups.map(({ projectUrl, members }) => (
        <div key={projectUrl ?? ''} className="flex flex-col items-start gap-0.5">
          <ul className="flex w-full flex-wrap items-start gap-2">
            {members.map((screen) => {
              const index = imageAt.get(screen.id)
              const tile = index === undefined ? undefined : tiles[index]
              return (
                <li
                  key={screen.id}
                  className="flex max-w-full min-w-0 flex-col gap-1"
                  style={{ width: nativeChatGeneratedScreenWidth(screen, MAX_THUMB_WIDTH) }}
                >
                  <div style={{ height: GENERATED_SCREEN_THUMB_HEIGHT }}>
                    {tile ? (
                      <NativeChatImageTile
                        preview={{ key: tile.key, register }}
                        block={tile.block}
                        runtimeContext={contextOf(tile.block)}
                        onOpen={() => setViewing(tiles.indexOf(tile))}
                        className="size-full"
                        imageClassName="size-full object-contain"
                      />
                    ) : (
                      <div className="flex size-full flex-col items-center justify-center gap-1 rounded-md border border-border bg-chat-canvas px-1.5 text-center text-xs text-chat-foreground-faint">
                        <ImageOff className="size-4 shrink-0" />
                        <span>{unavailable}</span>
                      </div>
                    )}
                  </div>
                  <span
                    className="truncate text-xs text-chat-foreground-faint"
                    title={screen.title}
                  >
                    {screen.title}
                  </span>
                </li>
              )
            })}
          </ul>
          {projectUrl ? (
            <Button
              size="xs"
              variant="ghost"
              className="max-w-full text-chat-foreground-faint"
              title={projectUrl}
              onClick={() => openHttpLink(projectUrl, { forceSystemBrowser: true })}
            >
              <ExternalLink aria-hidden />
              <span className="truncate">
                {projects > 1
                  ? t(
                      'components.native-chat.generatedScreens.openProject',
                      'Open in Stitch · {{title}}',
                      { title: members[0].title }
                    )
                  : t('components.native-chat.generatedScreens.open', 'Open in Stitch')}
              </span>
            </Button>
          ) : null}
        </div>
      ))}
      <NativeChatImageViewer
        {...viewer}
        runtimeContext={contextOf(selected?.block)}
        opener={rootRef}
      />
    </div>
  )
}
