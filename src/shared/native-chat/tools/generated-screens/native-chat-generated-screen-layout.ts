import type { NativeChatGeneratedScreen } from '../native-chat-tool-identity'

export const GENERATED_SCREEN_THUMB_HEIGHT = 160
// The minimum keeps a tall screen's title readable; the maximum keeps a wide one inside a narrow pane.
const MIN_WIDTH = 112
const DEFAULT_WIDTH = 240

export function nativeChatGeneratedScreenWidth(
  { width, height }: NativeChatGeneratedScreen,
  maxWidth: number
): number {
  return width && height
    ? Math.round(
        Math.min(maxWidth, Math.max(MIN_WIDTH, (GENERATED_SCREEN_THUMB_HEIGHT * width) / height))
      )
    : DEFAULT_WIDTH
}

/** Screens of one project stay together so each "Open in Stitch" sits under its own. */
export function nativeChatGeneratedScreensByProject(
  screens: readonly NativeChatGeneratedScreen[]
): { projectUrl: string | undefined; members: NativeChatGeneratedScreen[] }[] {
  const groups = new Map<string | undefined, NativeChatGeneratedScreen[]>()
  for (const screen of screens) {
    const group = groups.get(screen.projectUrl)
    if (group) {
      group.push(screen)
    } else {
      groups.set(screen.projectUrl, [screen])
    }
  }
  return Array.from(groups, ([projectUrl, members]) => ({ projectUrl, members }))
}
