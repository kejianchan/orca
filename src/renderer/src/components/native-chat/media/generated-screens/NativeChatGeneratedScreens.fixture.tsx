import { defineFixture } from '../../../../component-fixtures/component-fixture'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatGeneratedScreen } from '../../../../../../shared/native-chat/tools/native-chat-tool-identity'
import { NativeChatToolRun } from '../../tools/runs/NativeChatToolRun'

const PROJECT_A = 'https://stitch.withgoogle.com/projects/1001'
const PROJECT_B = 'https://stitch.withgoogle.com/projects/2002'
const LOCAL = { target: { kind: 'local' as const }, worktreeId: null, worktreePath: null }

function screen(
  id: string,
  title: string,
  width: number,
  height: number,
  extra: Partial<NativeChatGeneratedScreen> = {}
): NativeChatGeneratedScreen {
  return {
    id,
    title,
    width,
    height,
    projectUrl: PROJECT_A,
    imagePath: `/fixtures/${id}-${width}x${height}.png`,
    ...extra
  }
}

/** A made-up screen: a header bar and rows, drawn at the size its path names. */
function drawScreen(width: number, height: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    return ''
  }
  context.fillStyle = '#f4efe6'
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#8a5a2b'
  context.fillRect(0, 0, width, 96)
  for (let top = 130; top + 90 < height; top += 120) {
    context.fillStyle = '#d9c7a8'
    context.fillRect(32, top, width - 64, 90)
    context.fillStyle = '#5d7a5b'
    context.fillRect(56, top + 24, Math.round(width / 3), 40)
  }
  return canvas.toDataURL('image/png').split(',')[1]
}

function stubImageReads(): void {
  window.api.fs.readFile = async ({ filePath }) => {
    const size = /-(\d+)x(\d+)\.png$/.exec(filePath)
    if (!size || filePath.includes('broken')) {
      throw new Error('unreadable')
    }
    return {
      content: drawScreen(Number(size[1]), Number(size[2])),
      isBinary: true,
      isImage: true,
      mimeType: 'image/png'
    }
  }
}

function run(screens: NativeChatGeneratedScreen[], width: number) {
  const blocks: NativeChatBlock[] = [
    {
      type: 'tool-call',
      name: 'mcp__stitch__generate_variants',
      input: {},
      state: 'completed',
      generatedScreens: screens
    }
  ]
  return defineFixture({
    width,
    setup: stubImageReads,
    interact: () => new Promise((resolve) => setTimeout(resolve, 800)),
    render: () => <NativeChatToolRun blocks={blocks} expandSignal={false} runtimeContext={LOCAL} />
  })
}

const LANDSCAPE = [
  screen('a', '总览卡-进度', 2560, 2048),
  screen('b', '阶段清单', 2560, 2048),
  screen('c', '步骤条-记录', 2560, 2048)
]

export const landscape = run(LANDSCAPE, 800)

export const mixed = run(
  [
    screen('d', '手机长图：订单详情与完整的历史记录', 780, 3600),
    screen('e', '桌面总览', 2560, 2048),
    screen('f', '超宽横幅', 3200, 600),
    screen('g', '手机首页', 780, 1768)
  ],
  800
)

export const failures = run(
  [
    screen('h', '总览卡-进度', 2560, 2048),
    screen('i', '取图失败的画面', 780, 1768, { imagePath: undefined }),
    screen('broken', '本地图片读不出来', 2560, 2048)
  ],
  800
)

export const projects = run(
  [
    screen('j', '总览卡-进度', 2560, 2048),
    screen('k', '阶段清单', 2560, 2048),
    screen('l', '登录页', 780, 1768, { projectUrl: PROJECT_B })
  ],
  800
)

export const narrow = run(
  [...LANDSCAPE, screen('m', '变体四', 2560, 2048), screen('n', '变体五', 780, 1768)],
  340
)

export const viewer = defineFixture({
  ...run(LANDSCAPE, 800),
  interact: async (frame) => {
    await new Promise((resolve) => setTimeout(resolve, 800))
    frame.querySelector<HTMLButtonElement>('li button')?.click()
    await new Promise((resolve) => setTimeout(resolve, 800))
  }
})
