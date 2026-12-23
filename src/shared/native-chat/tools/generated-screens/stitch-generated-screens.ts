// Reads Stitch's tool results; the format is pinned in docs/reference/stitch-screens-in-chat.md.

import { sliceAtCodeUnitLimit } from '../../../text/surrogate-safe-text-slice'
import type { NativeChatGeneratedScreen } from '../native-chat-tool-identity'

const STITCH_RESOURCE_PREFIX = 'ui://stitch.googleapis.com/'
const STITCH_PROJECT_URL = 'https://stitch.withgoogle.com/projects/'
const PROJECT_ID = /^\d+$/
// The name goes back to the server as a tool argument, so nothing but this shape passes.
const SCREENSHOT_NAME = /^projects\/\d+\/files\/[A-Za-z0-9_-]+$/
// A call makes at most 5; an abnormal reply must not start downloads and prompts without end.
const MAX_SCREENS = 20
const MAX_TITLE_LENGTH = 200

export type StitchGeneratedScreen = Omit<NativeChatGeneratedScreen, 'imagePath'> & {
  screenshotName?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export function isStitchMcpAppResource(uri: unknown): boolean {
  return typeof uri === 'string' && uri.startsWith(STITCH_RESOURCE_PREFIX)
}

function dimension(value: unknown): number | undefined {
  const size = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0
  return Number.isSafeInteger(size) && size > 0 ? size : undefined
}

/** A result's payload. Stitch also spells it out as JSON text, all that some Claude frames keep. */
export function readStitchResultContent(result: unknown): Record<string, unknown> | null {
  if (!isRecord(result)) {
    return null
  }
  if (isRecord(result.structuredContent)) {
    return result.structuredContent
  }
  for (const block of list(result.content)) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
      try {
        const parsed: unknown = JSON.parse(block.text)
        if (isRecord(parsed)) {
          return parsed
        }
      } catch {
        // Plain or cut-off text carries no payload.
      }
    }
  }
  return null
}

/** The new screens of a whole CallToolResult; each id once, and [] for anything else. */
export function readStitchGeneratedScreens(result: unknown): StitchGeneratedScreen[] {
  const content = readStitchResultContent(result)
  if (!content) {
    return []
  }
  const { projectId } = content
  const projectUrl =
    typeof projectId === 'string' && PROJECT_ID.test(projectId)
      ? `${STITCH_PROJECT_URL}${projectId}`
      : undefined
  const screens = new Map<string, StitchGeneratedScreen>()
  for (const component of list(content.outputComponents)) {
    const design = isRecord(component) && isRecord(component.design) ? component.design : null
    for (const screen of list(design?.screens)) {
      if (!isRecord(screen)) {
        continue
      }
      const { id, title, screenshot } = screen
      if (typeof id !== 'string' || !id || typeof title !== 'string' || screens.has(id)) {
        continue
      }
      const width = dimension(screen.width)
      const height = dimension(screen.height)
      const name = isRecord(screenshot) ? screenshot.name : undefined
      screens.set(id, {
        id,
        title: sliceAtCodeUnitLimit(title, MAX_TITLE_LENGTH),
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
        ...(projectUrl ? { projectUrl } : {}),
        ...(typeof name === 'string' && SCREENSHOT_NAME.test(name) ? { screenshotName: name } : {})
      })
    }
  }
  return [...screens.values()].slice(0, MAX_SCREENS)
}
