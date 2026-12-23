import { useMemo } from 'react'
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import {
  GENERATED_SCREEN_THUMB_HEIGHT,
  nativeChatGeneratedScreensByProject,
  nativeChatGeneratedScreenWidth
} from '../../../../../../src/shared/native-chat/tools/generated-screens/native-chat-generated-screen-layout'
import { nativeChatRunGeneratedScreens } from '../../../../../../src/shared/native-chat/tools/generated-screens/native-chat-generated-screens'
import type { NativeChatBlock } from '../../../../../../src/shared/native-chat/native-chat-types'
import type { NativeChatGeneratedScreen } from '../../../../../../src/shared/native-chat/tools/native-chat-tool-identity'
import { openExternalLink } from '../../../../platform/external-links/external-link'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { pressedStyle } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { ImageAttachment } from '../message-content/MobileNativeChatImageAttachment'
import { generatedScreenStylesSheet } from './mobile-native-chat-generated-screen-styles'

const MAX_THUMB_WIDTH = 280

/** What a run shows without opening it: the images it read, then the screens it generated. */
export function MobileNativeChatToolRunMedia({
  blocks,
  viewedImages,
  style,
  ...list
}: {
  blocks: readonly NativeChatBlock[]
  viewedImages?: React.ReactNode
  style: StyleProp<ViewStyle>
  fontScale: number
  onLongPress?: () => void
}): React.JSX.Element {
  const screens = useMemo(() => nativeChatRunGeneratedScreens(blocks), [blocks])
  return (
    <>
      {viewedImages ? <View style={style}>{viewedImages}</View> : null}
      {/* Most runs generate nothing, so they take no theme or language subscription. */}
      {screens.length > 0 ? <GeneratedScreenList screens={screens} {...list} /> : null}
    </>
  )
}

/** The screens a run generated or edited; a tap opens the transcript's image viewer. */
function GeneratedScreenList({
  screens,
  fontScale,
  onLongPress
}: {
  screens: readonly NativeChatGeneratedScreen[]
  fontScale: number
  onLongPress?: () => void
}): React.JSX.Element {
  const styles = useThemedStyles(generatedScreenStylesSheet)
  const t = useMobileTranslation()
  const groups = nativeChatGeneratedScreensByProject(screens)
  const projects = groups.filter((group) => group.projectUrl).length
  const textSize = { fontSize: styles.screenText.fontSize * fontScale }
  return (
    <>
      {groups.map(({ projectUrl, members }) => (
        <View key={projectUrl ?? ''} style={styles.screenGroup}>
          <View style={styles.screenRow}>
            {members.map((screen) => {
              const box = {
                width: nativeChatGeneratedScreenWidth(screen, MAX_THUMB_WIDTH),
                height: GENERATED_SCREEN_THUMB_HEIGHT
              }
              const unavailable = (
                <View style={[styles.screenUnavailable, box]}>
                  <Text style={[styles.screenText, textSize]}>
                    {t('chat.generatedScreens.unavailable', 'Preview unavailable')}
                  </Text>
                </View>
              )
              return (
                <View key={screen.id} style={[styles.screen, { width: box.width }]}>
                  {screen.imagePath ? (
                    <ImageAttachment
                      block={{ type: 'image-ref', path: screen.imagePath, alt: screen.title }}
                      fontScale={fontScale}
                      onLongPress={onLongPress}
                      thumbnail={{ style: box, unavailable }}
                    />
                  ) : (
                    unavailable
                  )}
                  <Text style={[styles.screenText, textSize]} numberOfLines={1}>
                    {screen.title}
                  </Text>
                </View>
              )
            })}
          </View>
          {projectUrl ? (
            <Pressable
              style={({ pressed }) => [styles.screenLink, pressed && pressedStyle]}
              onPress={() => void openExternalLink(projectUrl)}
              accessibilityRole="link"
            >
              <Text style={[styles.screenText, textSize]} numberOfLines={1}>
                {projects > 1
                  ? t('chat.generatedScreens.openProject', 'Open in Stitch · {{title}}', {
                      title: members[0].title
                    })
                  : t('chat.generatedScreens.open', 'Open in Stitch')}
                {' ↗'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </>
  )
}
